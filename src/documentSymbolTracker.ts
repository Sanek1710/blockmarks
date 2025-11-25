import * as vscode from 'vscode';
import { BookmarkManager } from './bookmarkManager';

export class DocumentSymbolTracker {
	private disposables: vscode.Disposable[] = [];
	private bookmarkManager: BookmarkManager;
	private symbolCache: Map<string, vscode.DocumentSymbol[]> = new Map();

	constructor(bookmarkManager: BookmarkManager) {
		this.bookmarkManager = bookmarkManager;
		this.setupTracking();
	}

	private setupTracking() {
		// Track document changes
		const onDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument(async (e) => {
			// Debounce: wait a bit for LSP to update
			setTimeout(async () => {
				await this.updateSymbolsForDocument(e.document.uri);
			}, 300);
		}, null, this.disposables);

		// Track when documents are opened
		const onDidOpenTextDocument = vscode.workspace.onDidOpenTextDocument(async (document) => {
			await this.updateSymbolsForDocument(document.uri);
		}, null, this.disposables);

		// Track when active editor changes
		const onDidChangeActiveEditor = vscode.window.onDidChangeActiveTextEditor(async (editor) => {
			if (editor) {
				await this.updateSymbolsForDocument(editor.document.uri);
			}
		}, null, this.disposables);

		// Initial load for all open documents
		vscode.workspace.textDocuments.forEach(async (doc) => {
			await this.updateSymbolsForDocument(doc.uri);
		});
	}

	private async updateSymbolsForDocument(uri: vscode.Uri) {
		try {
			const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
				'vscode.executeDocumentSymbolProvider',
				uri
			);

			if (symbols && symbols.length > 0) {
				this.symbolCache.set(uri.toString(), symbols);
				await this.bookmarkManager.syncWithDocumentSymbols(uri, symbols);
			}
		} catch (error) {
			// Document might not have symbol provider
			console.debug(`No symbol provider for ${uri.toString()}`);
		}
	}

	async getSymbolAtPosition(uri: vscode.Uri, position: vscode.Position): Promise<vscode.DocumentSymbol | null> {
		// First try cache
		let symbols = this.symbolCache.get(uri.toString());
		 
		// If not in cache, fetch
		if (!symbols) {
			try {
				symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
					'vscode.executeDocumentSymbolProvider',
					uri
				);
				if (symbols) {
					this.symbolCache.set(uri.toString(), symbols);
				}
			} catch (error) {
				return null;
			}
		}

		if (!symbols) {
			return null;
		}

		// Find the symbol at the given position
		const findSymbol = (symbols: vscode.DocumentSymbol[]): vscode.DocumentSymbol | null => {
			for (const symbol of symbols) {
				if (symbol.range.contains(position)) {
					// Check children first (more specific)
					if (symbol.children && symbol.children.length > 0) {
						const child = findSymbol(symbol.children);
						if (child) {
							return child;
						}
					}
					return symbol;
				}
			}
			return null;
		};

		return findSymbol(symbols);
	}

	dispose() {
		this.disposables.forEach(d => d.dispose());
		this.disposables = [];
	}
}

