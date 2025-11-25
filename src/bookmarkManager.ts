import * as vscode from 'vscode';

export interface Bookmark {
	id: string;
	fileUri: string;
	symbolName: string;
	range: vscode.Range;
	lineNumber: number; // For display purposes
	code: string; // Cached code content
}

export class BookmarkManager {
	private bookmarks: Map<string, Bookmark> = new Map();
	private context: vscode.ExtensionContext;
	private _onDidChangeBookmarks = new vscode.EventEmitter<void>();
	public readonly onDidChangeBookmarks = this._onDidChangeBookmarks.event;

	constructor(context: vscode.ExtensionContext) {
		this.context = context;
		this.loadBookmarks();
	}

	private loadBookmarks() {
		const stored = this.context.workspaceState.get<Bookmark[]>('blockmarks.bookmarks', []);
		for (const bookmark of stored) {
			this.bookmarks.set(bookmark.id, bookmark);
		}
	}

	private saveBookmarks() {
		const bookmarks = Array.from(this.bookmarks.values());
		this.context.workspaceState.update('blockmarks.bookmarks', bookmarks);
		this._onDidChangeBookmarks.fire();
	}

	async addBookmark(uri: vscode.Uri, symbol: vscode.DocumentSymbol): Promise<Bookmark | null> {
		const document = await vscode.workspace.openTextDocument(uri);
		const range = symbol.range;
		const code = document.getText(range);
		
		const bookmark: Bookmark = {
			id: `${uri.toString()}#${symbol.name}#${range.start.line}#${range.start.character}`,
			fileUri: uri.toString(),
			symbolName: symbol.name,
			range: range,
			lineNumber: range.start.line + 1,
			code: code
		};

		this.bookmarks.set(bookmark.id, bookmark);
		this.saveBookmarks();
		return bookmark;
	}

	removeBookmark(id: string): boolean {
		const removed = this.bookmarks.delete(id);
		if (removed) {
			this.saveBookmarks();
		}
		return removed;
	}

	hasBookmark(id: string): boolean {
		return this.bookmarks.has(id);
	}

	getBookmark(id: string): Bookmark | undefined {
		return this.bookmarks.get(id);
	}

	getAllBookmarks(): Bookmark[] {
		return Array.from(this.bookmarks.values());
	}

	getBookmarksForFile(uri: vscode.Uri): Bookmark[] {
		return this.getAllBookmarks().filter(b => b.fileUri === uri.toString());
	}

	async updateBookmarkCode(uri: vscode.Uri, symbol: vscode.DocumentSymbol): Promise<boolean> {
		const document = await vscode.workspace.openTextDocument(uri);
		const range = symbol.range;
		const id = `${uri.toString()}#${symbol.name}#${range.start.line}#${range.start.character}`;
		
		const bookmark = this.bookmarks.get(id);
		if (bookmark) {
			bookmark.range = range;
			bookmark.code = document.getText(range);
			bookmark.lineNumber = range.start.line + 1;
			// Don't save here - let the caller save after all updates
			return true;
		}
		return false;
	}

	async syncWithDocumentSymbols(uri: vscode.Uri, symbols: vscode.DocumentSymbol[]): Promise<void> {
		const fileBookmarks = this.getBookmarksForFile(uri);
		const document = await vscode.workspace.openTextDocument(uri);
		
		// Create a map of all symbols by name (to handle cases where line numbers changed)
		const symbolsByName = new Map<string, vscode.DocumentSymbol[]>();
		const collectSymbols = (symbols: vscode.DocumentSymbol[]) => {
			for (const symbol of symbols) {
				if (!symbolsByName.has(symbol.name)) {
					symbolsByName.set(symbol.name, []);
				}
				symbolsByName.get(symbol.name)!.push(symbol);
				if (symbol.children) {
					collectSymbols(symbol.children);
				}
			}
		};
		collectSymbols(symbols);

		// Update ALL bookmarks in the file - match by symbol name and update ranges
		for (const bookmark of fileBookmarks) {
			const candidates = symbolsByName.get(bookmark.symbolName) || [];
			
			if (candidates.length === 0) {
				// Symbol no longer exists, keep bookmark as orphaned
				continue;
			}
			
			// Find the best matching symbol
			let matchedSymbol: vscode.DocumentSymbol | null = null;
			
			// First, try exact match by old position (for unchanged symbols)
			for (const symbol of candidates) {
				if (symbol.range.start.line === bookmark.range.start.line && 
					symbol.range.start.character === bookmark.range.start.character) {
					matchedSymbol = symbol;
					break;
				}
			}
			
			// If no exact match, try to match by code content similarity
			if (!matchedSymbol) {
				const bookmarkCode = bookmark.code.trim();
				let bestMatch: { symbol: vscode.DocumentSymbol; similarity: number } | null = null;
				
				for (const symbol of candidates) {
					const symbolCode = document.getText(symbol.range).trim();
					
					// Calculate similarity (simple approach: compare code content)
					if (symbolCode === bookmarkCode) {
						matchedSymbol = symbol;
						break; // Perfect match
					}
					
					// Check if the start of the code matches (for cases where content changed slightly)
					const minLen = Math.min(symbolCode.length, bookmarkCode.length, 100);
					if (minLen > 0) {
						const similarity = symbolCode.substring(0, minLen) === bookmarkCode.substring(0, minLen) 
							? minLen / Math.max(symbolCode.length, bookmarkCode.length)
							: 0;
						
						if (!bestMatch || similarity > bestMatch.similarity) {
							bestMatch = { symbol, similarity };
						}
					}
				}
				
				// Use best match if similarity is high enough, or if there's only one candidate
				if (!matchedSymbol) {
					if (candidates.length === 1) {
						matchedSymbol = candidates[0];
					} else if (bestMatch && bestMatch.similarity > 0.5) {
						matchedSymbol = bestMatch.symbol;
					}
				}
			}
			
			if (matchedSymbol) {
				// Always update the bookmark with the new symbol range and code
				const newId = `${uri.toString()}#${matchedSymbol.name}#${matchedSymbol.range.start.line}#${matchedSymbol.range.start.character}`;
				
				// If the ID changed (position changed), we need to update the map
				if (bookmark.id !== newId) {
					// Remove old bookmark
					this.bookmarks.delete(bookmark.id);
					
					// Create updated bookmark
					const updatedBookmark: Bookmark = {
						id: newId,
						fileUri: bookmark.fileUri,
						symbolName: matchedSymbol.name,
						range: matchedSymbol.range,
						lineNumber: matchedSymbol.range.start.line + 1,
						code: document.getText(matchedSymbol.range)
					};
					
					this.bookmarks.set(newId, updatedBookmark);
				} else {
					// Same ID, just update the range and code
					await this.updateBookmarkCode(uri, matchedSymbol);
				}
			}
			// If no match found, keep the bookmark as "orphaned"
		}
		
		// Save after all updates
		this.saveBookmarks();
	}

	clearAll(): void {
		this.bookmarks.clear();
		this.saveBookmarks();
	}
}

