import * as vscode from 'vscode';
import { BookmarkManager, Bookmark } from './bookmarkManager';

export class BookmarkCodeWebviewProvider {
	private panel: vscode.WebviewPanel | undefined;
	private context: vscode.ExtensionContext;
	private bookmarkManager: BookmarkManager;

	constructor(context: vscode.ExtensionContext, bookmarkManager: BookmarkManager) {
		this.context = context;
		this.bookmarkManager = bookmarkManager;
	}

	public show() {
		if (this.panel) {
			this.panel.reveal();
			this.updateContent(); // Refresh content when revealing
			return;
		}

		this.panel = vscode.window.createWebviewPanel(
			'blockmarksCodeView',
			'Bookmarks Code View',
			vscode.ViewColumn.Beside,
			{
				enableScripts: true,
				retainContextWhenHidden: true,
				localResourceRoots: []
			}
		);

		this.updateContent();
		
		this.panel.onDidDispose(() => {
			this.panel = undefined;
		});

		// Handle messages from webview
		this.panel.webview.onDidReceiveMessage(async (message) => {
			if (message.command === 'openBookmark') {
				const bookmark = this.bookmarkManager.getBookmark(message.bookmarkId);
				if (bookmark) {
					const uri = vscode.Uri.parse(bookmark.fileUri);
					try {
						const document = await vscode.workspace.openTextDocument(uri);
						const editor = await vscode.window.showTextDocument(document);
						editor.selection = new vscode.Selection(bookmark.range.start, bookmark.range.end);
						editor.revealRange(bookmark.range, vscode.TextEditorRevealType.InCenter);
					} catch (error) {
						vscode.window.showErrorMessage(`Failed to open bookmark: ${error}`);
					}
				}
			}
		});

		// Update when bookmarks change
		this.bookmarkManager.onDidChangeBookmarks(() => {
			if (this.panel) {
				this.updateContent();
			}
		});
	}

	private async updateContent() {
		if (!this.panel) {
			return;
		}

		try {
			const bookmarks = this.bookmarkManager.getAllBookmarks();
			
			if (bookmarks.length === 0) {
				this.panel.webview.html = this.getEmptyHtml();
				return;
			}

		// Group bookmarks by file
		const bookmarksByFile = new Map<string, Bookmark[]>();
		for (const bookmark of bookmarks) {
			const fileUri = vscode.Uri.parse(bookmark.fileUri);
			const fileName = vscode.workspace.asRelativePath(fileUri) || fileUri.fsPath.split('/').pop() || fileUri.fsPath;
			
			if (!bookmarksByFile.has(fileName)) {
				bookmarksByFile.set(fileName, []);
			}
			bookmarksByFile.get(fileName)!.push(bookmark);
		}

			// Get language for each bookmark
			const codeBlocks: Array<{ bookmark: Bookmark; fileName: string; language: string }> = [];
			
			for (const [fileName, fileBookmarks] of bookmarksByFile) {
				for (const bookmark of fileBookmarks) {
					const fileUri = vscode.Uri.parse(bookmark.fileUri);
					const language = this.detectLanguage(fileUri);
					codeBlocks.push({ bookmark, fileName, language });
				}
			}

			this.panel.webview.html = this.getHtml(codeBlocks);
		} catch (error) {
			console.error('Error updating webview content:', error);
			if (this.panel) {
				this.panel.webview.html = `<html><body><h1>Error loading bookmarks</h1><p>${error}</p></body></html>`;
			}
		}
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
		return languageMap[ext || ''] || 'plaintext';
	}

	private escapeHtml(text: string): string {
		return text
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;')
			.replace(/'/g, '&#039;');
	}

	private getEmptyHtml(): string {
		const vscodeStyles = `
			:root {
				--vscode-font-family: Consolas, "Courier New", monospace;
				--vscode-foreground: #cccccc;
				--vscode-editor-background: #1e1e1e;
				--vscode-descriptionForeground: #989898;
			}
		`;
		return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>Bookmarks Code View</title>
	<style>
		${vscodeStyles}
		body {
			font-family: var(--vscode-font-family);
			color: var(--vscode-foreground);
			background-color: var(--vscode-editor-background);
			padding: 20px;
		}
		.empty-state {
			text-align: center;
			padding: 40px;
			color: var(--vscode-descriptionForeground);
		}
	</style>
</head>
<body>
	<div class="empty-state">
		<h2>No bookmarks yet</h2>
		<p>Use <kbd>Ctrl+Alt+K</kbd> to bookmark a code block</p>
	</div>
</body>
</html>`;
	}

	private getHtml(codeBlocks: Array<{ bookmark: Bookmark; fileName: string; language: string }>): string {
		if (!this.panel) {
			return '';
		}

		// Get VS Code theme colors using webview API
		const theme = vscode.window.activeColorTheme;
		const isDark = theme.kind === vscode.ColorThemeKind.Dark || theme.kind === vscode.ColorThemeKind.HighContrast;
		
		// Use webview's CSS variables - these are automatically injected by VS Code
		const vscodeStyles = `
			/* VS Code automatically injects CSS variables in webviews */
		`;

		let html = `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>Bookmarks Code View</title>
	<style>
		${vscodeStyles}
		* {
			box-sizing: border-box;
			margin: 0;
			padding: 0;
		}
		body {
			font-family: var(--vscode-font-family);
			color: var(--vscode-foreground);
			background-color: var(--vscode-editor-background);
			padding: 0;
			overflow-x: hidden;
		}
		.bookmark-section {
			margin-bottom: 0;
			border-bottom: 1px solid var(--vscode-panel-border);
		}
		.bookmark-header {
			background-color: var(--vscode-list-hoverBackground);
			padding: 8px 12px;
			font-size: 12px;
			cursor: pointer;
			user-select: none;
			display: flex;
			align-items: center;
			gap: 8px;
			transition: background-color 0.1s;
		}
		.bookmark-header:hover {
			background-color: var(--vscode-list-activeSelectionBackground);
		}
		.bookmark-header.expanded .icon {
			transform: rotate(90deg);
		}
		.icon {
			display: inline-block;
			width: 16px;
			height: 16px;
			transition: transform 0.2s;
			font-size: 10px;
			text-align: center;
			line-height: 16px;
			color: var(--vscode-icon-foreground);
		}
		.bookmark-title {
			font-weight: 600;
			flex: 1;
		}
		.bookmark-location {
			color: var(--vscode-descriptionForeground);
			font-size: 11px;
		}
		.bookmark-location a {
			color: var(--vscode-textLink-foreground);
			text-decoration: none;
		}
		.bookmark-location a:hover {
			text-decoration: underline;
		}
		.code-block {
			display: none;
			background-color: var(--vscode-editor-background);
			border-top: 1px solid var(--vscode-panel-border);
		}
		.code-block.expanded {
			display: block;
		}
		.code-content {
			position: relative;
			overflow-x: auto;
		}
		.code-wrapper {
			position: relative;
			font-family: var(--vscode-font-family);
			font-size: 14px;
			line-height: 19px;
		}
		.code-line {
			display: flex;
			min-height: 19px;
		}
		.line-number {
			display: inline-block;
			width: 50px;
			padding: 0 16px 0 10px;
			text-align: right;
			color: #858585;
			user-select: none;
			flex-shrink: 0;
		}
		.line-content {
			flex: 1;
			padding-left: 16px;
			padding-right: 16px;
			white-space: pre;
			font-family: var(--vscode-font-family);
			color: var(--vscode-foreground);
		}
		.code-line:hover .line-content {
			background-color: rgba(128, 128, 128, 0.1);
		}
	</style>
</head>
<body>`;

		// Group by file
		const byFile = new Map<string, typeof codeBlocks>();
		for (const block of codeBlocks) {
			if (!byFile.has(block.fileName)) {
				byFile.set(block.fileName, []);
			}
			byFile.get(block.fileName)!.push(block);
		}

		let sectionIndex = 0;
		for (const [fileName, blocks] of byFile) {
			for (const block of blocks) {
				const lines = block.bookmark.code.split('\n');
				const startLine = block.bookmark.range.start.line + 1;
				
				html += `
	<div class="bookmark-section">
		<div class="bookmark-header expanded" onclick="toggleSection(${sectionIndex})">
			<span class="icon">▶</span>
			<span class="bookmark-title">${this.escapeHtml(block.bookmark.symbolName)}</span>
			<span class="bookmark-location">
				<a href="#" onclick="event.stopPropagation(); openBookmark('${block.bookmark.id}'); return false;">
					${this.escapeHtml(fileName)}:${block.bookmark.lineNumber}
				</a>
			</span>
		</div>
		<div class="code-block expanded" id="section-${sectionIndex}">
			<div class="code-content">
				<div class="code-wrapper">`;
				
				lines.forEach((line, index) => {
					const lineNum = startLine + index;
					const escapedLine = this.escapeHtml(line);
					html += `
					<div class="code-line">
						<span class="line-number">${lineNum}</span>
						<span class="line-content">${escapedLine || ' '}</span>
					</div>`;
				});
				
				html += `
				</div>
			</div>
		</div>
	</div>`;
				sectionIndex++;
			}
		}

		html += `
	<script>
		(function() {
			const vscode = acquireVsCodeApi();
			
			window.toggleSection = function(index) {
				const header = event.currentTarget;
				const section = document.getElementById('section-' + index);
				if (header && section) {
					header.classList.toggle('expanded');
					section.classList.toggle('expanded');
				}
			};
			
			window.openBookmark = function(bookmarkId) {
				vscode.postMessage({
					command: 'openBookmark',
					bookmarkId: bookmarkId
				});
			};
		})();
	</script>
</body>
</html>`;

		return html;
	}

	public dispose() {
		if (this.panel) {
			this.panel.dispose();
		}
	}
}
