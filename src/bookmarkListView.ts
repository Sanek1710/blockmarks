import * as vscode from 'vscode';
import { BookmarkManager, Bookmark } from './bookmarkManager';

export class BookmarkListTreeItem extends vscode.TreeItem {
	constructor(
		public readonly bookmark: Bookmark,
		public readonly collapsibleState: vscode.TreeItemCollapsibleState
	) {
		super(bookmark.symbolName, collapsibleState);
		
		const uri = vscode.Uri.parse(bookmark.fileUri);
		const fileName = vscode.workspace.asRelativePath(uri) || uri.fsPath.split('/').pop() || uri.fsPath;
		
		this.description = `${fileName}:${bookmark.lineNumber}`;
		this.tooltip = `${bookmark.symbolName}\n${fileName}:${bookmark.lineNumber}\n${bookmark.code.substring(0, 100)}...`;
		this.contextValue = 'bookmark';
		this.command = {
			command: 'blockmarks.openBookmark',
			title: 'Open Bookmark',
			arguments: [bookmark]
		};
	}
}

export class BookmarkListProvider implements vscode.TreeDataProvider<BookmarkListTreeItem> {
	private _onDidChangeTreeData = new vscode.EventEmitter<BookmarkListTreeItem | undefined | null | void>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

	constructor(private bookmarkManager: BookmarkManager) {
		bookmarkManager.onDidChangeBookmarks(() => {
			this._onDidChangeTreeData.fire();
		});
	}

	refresh(): void {
		this._onDidChangeTreeData.fire();
	}

	getTreeItem(element: BookmarkListTreeItem): vscode.TreeItem {
		return element;
	}

	getChildren(element?: BookmarkListTreeItem): Thenable<BookmarkListTreeItem[]> {
		if (!element) {
			const bookmarks = this.bookmarkManager.getAllBookmarks();
			return Promise.resolve(
				bookmarks.map(bookmark => new BookmarkListTreeItem(bookmark, vscode.TreeItemCollapsibleState.None))
			);
		}
		return Promise.resolve([]);
	}
}

