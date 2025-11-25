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
			this.saveBookmarks();
			return true;
		}
		return false;
	}

	async syncWithDocumentSymbols(uri: vscode.Uri, symbols: vscode.DocumentSymbol[]): Promise<void> {
		const fileBookmarks = this.getBookmarksForFile(uri);
		
		// Create a map of symbol identifiers
		const symbolMap = new Map<string, vscode.DocumentSymbol>();
		const collectSymbols = (symbols: vscode.DocumentSymbol[]) => {
			for (const symbol of symbols) {
				const key = `${symbol.name}#${symbol.range.start.line}#${symbol.range.start.character}`;
				symbolMap.set(key, symbol);
				if (symbol.children) {
					collectSymbols(symbol.children);
				}
			}
		};
		collectSymbols(symbols);

		// Update existing bookmarks if their symbols still exist
		for (const bookmark of fileBookmarks) {
			const key = `${bookmark.symbolName}#${bookmark.range.start.line}#${bookmark.range.start.character}`;
			const symbol = symbolMap.get(key);
			if (symbol) {
				// Symbol still exists, update the bookmark
				await this.updateBookmarkCode(uri, symbol);
			}
			// If symbol doesn't exist anymore, we keep the bookmark but it's "orphaned"
		}
	}

	clearAll(): void {
		this.bookmarks.clear();
		this.saveBookmarks();
	}
}

