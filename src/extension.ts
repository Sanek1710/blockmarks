import * as vscode from 'vscode';
import { BookmarkManager, Bookmark } from './bookmarkManager';
import { DocumentSymbolTracker } from './documentSymbolTracker';
import { BookmarkListProvider, BookmarkListTreeItem } from './bookmarkListView';
import { BookmarkCodeProvider, BookmarkCodeContentProvider, CodeBlockTreeItem, BookmarkCodeTreeItem } from './bookmarkCodeView';
import { BookmarkCodeWebviewProvider } from './bookmarkCodeWebview';

let bookmarkManager: BookmarkManager;
let symbolTracker: DocumentSymbolTracker;
let listProvider: BookmarkListProvider;
let codeProvider: BookmarkCodeProvider;
let codeContentProvider: BookmarkCodeContentProvider;
let codeWebviewProvider: BookmarkCodeWebviewProvider;
let bookmarkDecorationType: vscode.TextEditorDecorationType;

export function activate(context: vscode.ExtensionContext) {
	console.log('Blockmarks extension is now active!');

	// Create bookmark decoration type (gutter icon) - using a flag/bookmark icon
	// SVG for a bookmark/flag icon
	const bookmarkIconSvg = `
		<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
			<path d="M3 2V14L8 10L13 14V2H3Z" fill="#FFD700" stroke="#FFA500" stroke-width="1"/>
			<path d="M3 2H13" stroke="#FFA500" stroke-width="1.5"/>
		</svg>
	`;
	const bookmarkIconUri = vscode.Uri.parse(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(bookmarkIconSvg)}`);
	
	bookmarkDecorationType = vscode.window.createTextEditorDecorationType({
		gutterIconPath: bookmarkIconUri,
		gutterIconSize: 'contain',
		overviewRulerColor: new vscode.ThemeColor('editorWarning.foreground'),
		overviewRulerLane: vscode.OverviewRulerLane.Right
	});

	// Initialize bookmark manager
	bookmarkManager = new BookmarkManager(context);

	// Initialize document symbol tracker
	symbolTracker = new DocumentSymbolTracker(bookmarkManager);

	// Initialize tree providers
	listProvider = new BookmarkListProvider(bookmarkManager);
	codeProvider = new BookmarkCodeProvider(bookmarkManager);
	codeContentProvider = new BookmarkCodeContentProvider(bookmarkManager);
	codeWebviewProvider = new BookmarkCodeWebviewProvider(context, bookmarkManager);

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
		// Use webview instead of markdown document for better code rendering
		codeWebviewProvider.show();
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

	// Function to update bookmark decorations in all editors
	const updateBookmarkDecorations = () => {
		const bookmarks = bookmarkManager.getAllBookmarks();
		const decorationsByUri = new Map<string, vscode.DecorationOptions[]>();

		// Group decorations by URI
		for (const bookmark of bookmarks) {
			const uri = bookmark.fileUri;
			if (!decorationsByUri.has(uri)) {
				decorationsByUri.set(uri, []);
			}
			// Only show decoration on the first line of the bookmark
			const firstLineRange = new vscode.Range(
				bookmark.range.start.line,
				bookmark.range.start.character,
				bookmark.range.start.line,
				bookmark.range.start.character
			);
			decorationsByUri.get(uri)!.push({
				range: firstLineRange,
				hoverMessage: `Bookmark: ${bookmark.symbolName}`
			});
		}

		// Apply decorations to all visible editors
		vscode.window.visibleTextEditors.forEach(editor => {
			const uri = editor.document.uri.toString();
			const decorations = decorationsByUri.get(uri) || [];
			editor.setDecorations(bookmarkDecorationType, decorations);
		});
	};

	// Update decorations when bookmarks change
	bookmarkManager.onDidChangeBookmarks(() => {
		updateBookmarkDecorations();
	});

	// Update decorations when editors change
	vscode.window.onDidChangeVisibleTextEditors(() => {
		updateBookmarkDecorations();
	});

	// Update decorations when documents are opened
	vscode.workspace.onDidOpenTextDocument(() => {
		updateBookmarkDecorations();
	});

	// Initial decoration update
	updateBookmarkDecorations();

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
		symbolTracker,
		bookmarkDecorationType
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
