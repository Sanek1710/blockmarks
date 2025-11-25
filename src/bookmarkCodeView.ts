import * as vscode from 'vscode';
import { BookmarkManager, Bookmark } from './bookmarkManager';

export class BookmarkCodeTreeItem extends vscode.TreeItem {
	constructor(
		public readonly bookmark: Bookmark | null,
		public readonly collapsibleState: vscode.TreeItemCollapsibleState,
		public readonly isCodeBlock: boolean = false
	) {
		if (bookmark) {
			super(bookmark.symbolName, collapsibleState);
			
			const uri = vscode.Uri.parse(bookmark.fileUri);
			const fileName = vscode.workspace.asRelativePath(uri) || uri.fsPath.split('/').pop() || uri.fsPath;
			
			this.description = `${fileName}:${bookmark.lineNumber}`;
			this.tooltip = `${bookmark.symbolName}\n${fileName}:${bookmark.lineNumber}`;
			this.contextValue = 'bookmarkCode';
			this.command = {
				command: 'blockmarks.showCodeView',
				title: 'Show Code View',
				arguments: []
			};
		} else {
			super('', collapsibleState);
		}
	}
}

export class CodeBlockTreeItem extends vscode.TreeItem {
	constructor(
		public readonly bookmark: Bookmark,
		public readonly codePreview: string
	) {
		// Show first line of code as label
		const firstLine = codePreview.split('\n')[0].trim();
		const label = firstLine.length > 50 ? firstLine.substring(0, 50) + '...' : firstLine;
		super(label, vscode.TreeItemCollapsibleState.None);
		
		this.tooltip = codePreview;
		this.contextValue = 'codeBlock';
		this.command = {
			command: 'blockmarks.openBookmark',
			title: 'Open Bookmark',
			arguments: [bookmark]
		};
	}
}

export class BookmarkCodeProvider implements vscode.TreeDataProvider<BookmarkCodeTreeItem | CodeBlockTreeItem> {
	private _onDidChangeTreeData = new vscode.EventEmitter<BookmarkCodeTreeItem | CodeBlockTreeItem | undefined | null | void>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

	constructor(private bookmarkManager: BookmarkManager) {
		bookmarkManager.onDidChangeBookmarks(() => {
			this._onDidChangeTreeData.fire();
		});
	}

	refresh(): void {
		this._onDidChangeTreeData.fire();
	}

	getTreeItem(element: BookmarkCodeTreeItem | CodeBlockTreeItem): vscode.TreeItem {
		return element;
	}

	getChildren(element?: BookmarkCodeTreeItem | CodeBlockTreeItem): Thenable<(BookmarkCodeTreeItem | CodeBlockTreeItem)[]> {
		if (!element) {
			// Root level: show all bookmarks
			const bookmarks = this.bookmarkManager.getAllBookmarks();
			return Promise.resolve(
				bookmarks.map(bookmark => new BookmarkCodeTreeItem(bookmark, vscode.TreeItemCollapsibleState.Expanded))
			);
		} else if (element instanceof BookmarkCodeTreeItem && element.bookmark) {
			// Show code block as child
			return Promise.resolve([
				new CodeBlockTreeItem(element.bookmark, element.bookmark.code)
			]);
		}
		return Promise.resolve([]);
	}
}

// Custom text document content provider to show code blocks
export class BookmarkCodeContentProvider implements vscode.TextDocumentContentProvider {
	private _onDidChange = new vscode.EventEmitter<vscode.Uri>();
	readonly onDidChange = this._onDidChange.event;

	constructor(private bookmarkManager: BookmarkManager) {
		bookmarkManager.onDidChangeBookmarks(() => {
			this._onDidChange.fire(vscode.Uri.parse('blockmarks:code'));
		});
	}

	provideTextDocumentContent(uri: vscode.Uri): string | Thenable<string> {
		const bookmarks = this.bookmarkManager.getAllBookmarks();
		
		if (bookmarks.length === 0) {
			return 'No bookmarks yet. Use Ctrl+Alt+K to bookmark a code block.';
		}

		let content = '';
		
		for (const bookmark of bookmarks) {
			const fileUri = vscode.Uri.parse(bookmark.fileUri);
			const fileName = vscode.workspace.asRelativePath(fileUri) || fileUri.fsPath.split('/').pop() || fileUri.fsPath;
			const language = this.detectLanguage(fileUri);
			
			// Add header with file name and symbol name (similar to git diff view)
			content += `\n${'─'.repeat(80)}\n`;
			content += `📌 ${bookmark.symbolName}\n`;
			content += `   ${fileName}:${bookmark.lineNumber}\n`;
			content += `${'─'.repeat(80)}\n\n`;
			
			// Add the code block with syntax highlighting
			// Format similar to git diff but without the diff markers
			if (language) {
				content += `\`\`\`${language}\n`;
			}
			content += bookmark.code;
			if (language) {
				content += `\n\`\`\`\n`;
			}
			content += '\n';
		}
		
		return content;
	}

	private detectLanguage(uri: vscode.Uri): string {
		const ext = uri.fsPath.split('.').pop()?.toLowerCase();
		const languageMap: { [key: string]: string } = {
			'ts': 'typescript',
			'tsx': 'typescript',
			'js': 'javascript',
			'jsx': 'javascript',
			'py': 'python',
			'java': 'java',
			'cpp': 'cpp',
			'c': 'c',
			'cs': 'csharp',
			'go': 'go',
			'rs': 'rust',
			'rb': 'ruby',
			'php': 'php',
			'swift': 'swift',
			'kt': 'kotlin',
			'scala': 'scala',
			'html': 'html',
			'css': 'css',
			'scss': 'scss',
			'json': 'json',
			'xml': 'xml',
			'yaml': 'yaml',
			'yml': 'yaml',
			'md': 'markdown',
		};
		return languageMap[ext || ''] || '';
	}

	refresh(): void {
		this._onDidChange.fire(vscode.Uri.parse('blockmarks:code'));
	}
}

