import * as vscode from 'vscode';
import { BookmarkManager, Bookmark } from './bookmarkManager';
import { DocumentSymbolTracker } from './documentSymbolTracker';
import { BookmarkListProvider, BookmarkListTreeItem } from './bookmarkListView';
import { BookmarkCodeProvider, BookmarkCodeContentProvider, CodeBlockTreeItem, BookmarkCodeTreeItem } from './bookmarkCodeView';

let bookmarkManager: BookmarkManager;
let symbolTracker: DocumentSymbolTracker;
let listProvider: BookmarkListProvider;
let codeProvider: BookmarkCodeProvider;
let codeContentProvider: BookmarkCodeContentProvider;

export function activate(context: vscode.ExtensionContext) {
	console.log('Blockmarks extension is now active!');

	// Initialize bookmark manager
	bookmarkManager = new BookmarkManager(context);

	// Initialize document symbol tracker
	symbolTracker = new DocumentSymbolTracker(bookmarkManager);

	// Initialize tree providers
	listProvider = new BookmarkListProvider(bookmarkManager);
	codeProvider = new BookmarkCodeProvider(bookmarkManager);
	codeContentProvider = new BookmarkCodeContentProvider(bookmarkManager);

	// Register tree views
	const listView = vscode.window.createTreeView('blockmarks.list', {
		treeDataProvider: listProvider,
		showCollapseAll: false
	});

	const codeView = vscode.window.createTreeView('blockmarks.code', {
		treeDataProvider: codeProvider,
		showCollapseAll: false
	});

	// Register content provider for code view
	const contentProviderDisposable = vscode.workspace.registerTextDocumentContentProvider(
		'blockmarks',
		codeContentProvider
	);

	// Register commands
	const toggleBookmarkCommand = vscode.commands.registerCommand('blockmarks.toggleBookmark', async () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			vscode.window.showWarningMessage('No active editor');
			return;
		}

		const uri = editor.document.uri;
		const position = editor.selection.active;

		// Get symbol at cursor position
		const symbol = await symbolTracker.getSymbolAtPosition(uri, position);
		
		if (!symbol) {
			vscode.window.showWarningMessage('No symbol found at cursor position');
			return;
		}

		// Create bookmark ID
		const bookmarkId = `${uri.toString()}#${symbol.name}#${symbol.range.start.line}#${symbol.range.start.character}`;

		if (bookmarkManager.hasBookmark(bookmarkId)) {
			// Remove bookmark
			bookmarkManager.removeBookmark(bookmarkId);
			vscode.window.showInformationMessage(`Bookmark removed: ${symbol.name}`);
		} else {
			// Add bookmark
			const bookmark = await bookmarkManager.addBookmark(uri, symbol);
			if (bookmark) {
				vscode.window.showInformationMessage(`Bookmark added: ${symbol.name}`);
			}
		}
	});

	const openBookmarkCommand = vscode.commands.registerCommand('blockmarks.openBookmark', async (bookmark: Bookmark) => {
		const uri = vscode.Uri.parse(bookmark.fileUri);
		
		try {
			const document = await vscode.workspace.openTextDocument(uri);
			const editor = await vscode.window.showTextDocument(document);
			
			// Select the bookmarked range
			editor.selection = new vscode.Selection(bookmark.range.start, bookmark.range.end);
			editor.revealRange(bookmark.range, vscode.TextEditorRevealType.InCenter);
		} catch (error) {
			vscode.window.showErrorMessage(`Failed to open bookmark: ${error}`);
		}
	});

	const removeBookmarkCommand = vscode.commands.registerCommand('blockmarks.removeBookmark', async (item: BookmarkListTreeItem) => {
		if (item && item.bookmark) {
			bookmarkManager.removeBookmark(item.bookmark.id);
			vscode.window.showInformationMessage(`Bookmark removed: ${item.bookmark.symbolName}`);
		}
	});

	const clearAllCommand = vscode.commands.registerCommand('blockmarks.clearAllBookmarks', async () => {
		const result = await vscode.window.showWarningMessage(
			'Are you sure you want to clear all bookmarks?',
			{ modal: true },
			'Yes',
			'No'
		);
		
		if (result === 'Yes') {
			bookmarkManager.clearAll();
			vscode.window.showInformationMessage('All bookmarks cleared');
		}
	});

	const showCodeViewCommand = vscode.commands.registerCommand('blockmarks.showCodeView', async () => {
		const uri = vscode.Uri.parse('blockmarks:code');
		const document = await vscode.workspace.openTextDocument(uri);
		const editor = await vscode.window.showTextDocument(document, {
			viewColumn: vscode.ViewColumn.Beside,
			preview: false
		});
		// Set language to markdown for better rendering of code blocks
		await vscode.languages.setTextDocumentLanguage(document, 'markdown');
	});

	const refreshCommand = vscode.commands.registerCommand('blockmarks.refresh', () => {
		listProvider.refresh();
		codeProvider.refresh();
		codeContentProvider.refresh();
	});

	// Context menu for list view
	context.subscriptions.push(
		vscode.commands.registerCommand('blockmarks.removeBookmarkFromList', async (item: BookmarkListTreeItem) => {
			if (item && item.bookmark) {
				bookmarkManager.removeBookmark(item.bookmark.id);
			}
		})
	);

	// Context menu for code view
	context.subscriptions.push(
		vscode.commands.registerCommand('blockmarks.removeBookmarkFromCode', async (item: BookmarkCodeTreeItem | CodeBlockTreeItem) => {
			if (item instanceof BookmarkCodeTreeItem && item.bookmark) {
				bookmarkManager.removeBookmark(item.bookmark.id);
			} else if (item instanceof CodeBlockTreeItem) {
				bookmarkManager.removeBookmark(item.bookmark.id);
			}
		})
	);

	// Add all disposables
	context.subscriptions.push(
		toggleBookmarkCommand,
		openBookmarkCommand,
		removeBookmarkCommand,
		clearAllCommand,
		showCodeViewCommand,
		refreshCommand,
		listView,
		codeView,
		contentProviderDisposable,
		symbolTracker
	);

	// Show code view when clicking on code view tree items
	codeView.onDidChangeSelection(async (e) => {
		if (e.selection.length > 0) {
			const item = e.selection[0];
			if (item instanceof BookmarkCodeTreeItem || item instanceof CodeBlockTreeItem) {
				// Auto-open code view document when selecting items
				await vscode.commands.executeCommand('blockmarks.showCodeView');
			}
		}
	});
}

export function deactivate() {
	if (symbolTracker) {
		symbolTracker.dispose();
	}
}
