import * as vscode from 'vscode';
import { BookmarkManager, Bookmark } from './bookmarkManager';

interface Token {
	text: string;
	type: string;
	modifiers: string[];
	line: number;
	startChar: number;
	endChar: number;
}

export class BookmarkCodeWebviewProvider {
	private panel: vscode.WebviewPanel | undefined;
	private context: vscode.ExtensionContext;
	private bookmarkManager: BookmarkManager;
	private outputChannel: vscode.OutputChannel;

	constructor(context: vscode.ExtensionContext, bookmarkManager: BookmarkManager) {
		this.context = context;
		this.bookmarkManager = bookmarkManager;
		this.outputChannel = vscode.window.createOutputChannel('Blockmarks');
	}

	public show() {
		if (this.panel) {
			this.panel.reveal();
			this.updateContent();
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

			// Process each bookmark to get tokens
			const codeBlocks = await Promise.all(
				bookmarks.map(async (bookmark) => {
					const fileUri = vscode.Uri.parse(bookmark.fileUri);
					const fileName = vscode.workspace.asRelativePath(fileUri) || fileUri.fsPath.split('/').pop() || fileUri.fsPath;
					const tokens = await this.getTokensForBookmark(bookmark);
					return { bookmark, fileName, tokens };
				})
			);

			this.panel.webview.html = this.getHtml(codeBlocks);
		} catch (error) {
			this.outputChannel.appendLine(`Error updating webview content: ${error}`);
			this.outputChannel.show(true);
			if (this.panel) {
				this.panel.webview.html = `<html><body><h1>Error loading bookmarks</h1><p>${error}</p></body></html>`;
			}
		}
	}

	private async getTokensForBookmark(bookmark: Bookmark): Promise<Token[]> {
		try {
			const fileUri = vscode.Uri.parse(bookmark.fileUri);
			const doc = await vscode.workspace.openTextDocument(fileUri);

			this.outputChannel.appendLine(`Getting semantic tokens for ${bookmark.fileUri}`);
			this.outputChannel.appendLine(`Range: ${bookmark.range.start.line}:${bookmark.range.start.character} - ${bookmark.range.end.line}:${bookmark.range.end.character}`);

			// Get the legend first using the document-level command (not range-specific)
			const legendResult = await vscode.commands.executeCommand<vscode.SemanticTokensLegend | null>(
				'vscode.provideDocumentSemanticTokensLegend',
				doc.uri
			);

			if (!legendResult || !legendResult.tokenTypes || legendResult.tokenTypes.length === 0) {
				this.outputChannel.appendLine('WARNING: No legend available - returning empty array');
				this.outputChannel.show(true);
				return [];
			}

			this.outputChannel.appendLine(`Legend token types (${legendResult.tokenTypes.length}): ${legendResult.tokenTypes.join(', ')}`);
			this.outputChannel.appendLine(`Legend token modifiers (${legendResult.tokenModifiers.length}): ${legendResult.tokenModifiers.join(', ')}`);

			// Get semantic tokens for the specific range using the correct command
			const semanticTokens = await vscode.commands.executeCommand<vscode.SemanticTokens | null>(
				'vscode.provideDocumentSemanticTokens',
				doc.uri
			);

			this.outputChannel.appendLine(`Semantic tokens received: ${semanticTokens ? `data length: ${semanticTokens.data?.length || 0}` : 'null'}`);

			if (!semanticTokens || !semanticTokens.data || semanticTokens.data.length === 0) {
				this.outputChannel.appendLine('WARNING: No semantic tokens - returning empty array');
				this.outputChannel.show(true);
				return [];
			}

			// Decode semantic tokens with the correct legend and modifiers
			const tokens = this.decodeSemanticTokens(semanticTokens, doc, bookmark.range, legendResult);
			this.outputChannel.appendLine(`Decoded ${tokens.length} tokens`);
			
			// Log all tokens for debugging
			this.outputChannel.appendLine('=== ALL TOKENS ===');
			tokens.forEach((token, idx) => {
				if (idx < 50) { // Limit to first 50 tokens to avoid spam
					this.outputChannel.appendLine(`Token ${idx}: "${token.text}" | type: ${token.type} | modifiers: [${token.modifiers.join(', ')}] | line: ${token.line} | chars: ${token.startChar}-${token.endChar}`);
				}
			});
			if (tokens.length > 50) {
				this.outputChannel.appendLine(`... and ${tokens.length - 50} more tokens`);
			}
			
			return tokens;
		} catch (error) {
			this.outputChannel.appendLine(`ERROR getting tokens: ${error}`);
			this.outputChannel.show(true);
			// Return empty tokens instead of fallback
			return [];
		}
	}


	private decodeSemanticTokens(semanticTokens: vscode.SemanticTokens, doc: vscode.TextDocument, range: vscode.Range, legend: vscode.SemanticTokensLegend): Token[] {
		const tokens: Token[] = [];
		const data = semanticTokens.data;
		
		const tokenTypes = legend.tokenTypes;
		const tokenModifiers = legend.tokenModifiers;

		this.outputChannel.appendLine(`Decoding tokens with legend (${tokenTypes.length} types, ${tokenModifiers.length} modifiers)`);
		this.outputChannel.appendLine(`Data array length: ${data.length}, tokens: ${data.length / 5}`);

		let line = 0;
		let character = 0;
		const rangeStartLine = range.start.line;
		const rangeEndLine = range.end.line;

		const seenIndices = new Set<number>();
		const indexToText: { [key: number]: string[] } = {};

		for (let i = 0; i < data.length; i += 5) {
			const deltaLine = data[i];
			const deltaCharacter = data[i + 1];
			const length = data[i + 2];
			const tokenTypeIndex = data[i + 3];
			const tokenModifiersBitmask = data[i + 4];

			// Update position
			if (deltaLine > 0) {
				line += deltaLine;
				character = deltaCharacter;
			} else {
				character += deltaCharacter;
			}

			// Skip tokens outside our range
			if (line < rangeStartLine || line > rangeEndLine) {
				continue;
			}

			// Check if token is within range on the line
			if (line === rangeStartLine && character + length <= range.start.character) {
				continue;
			}
			if (line === rangeEndLine && character >= range.end.character) {
				continue;
			}

			// Get token text from document
			if (line < doc.lineCount) {
				const docLine = doc.lineAt(line);
				const startChar = Math.max(character, line === rangeStartLine ? range.start.character : 0);
				const endChar = Math.min(character + length, line === rangeEndLine ? range.end.character : docLine.text.length);
				
				if (startChar < endChar) {
					const tokenText = docLine.text.substring(startChar, endChar);
					
					if (tokenText.trim().length > 0) {
						// Get token type directly from legend using index
						const tokenType = tokenTypeIndex < tokenTypes.length 
							? tokenTypes[tokenTypeIndex] 
							: 'variable';

						// Decode modifiers from bitmask
						const activeModifiers: string[] = [];
						for (let modIndex = 0; modIndex < tokenModifiers.length; modIndex++) {
							if (tokenModifiersBitmask & (1 << modIndex)) {
								activeModifiers.push(tokenModifiers[modIndex]);
							}
						}

						seenIndices.add(tokenTypeIndex);
						if (!indexToText[tokenTypeIndex]) {
							indexToText[tokenTypeIndex] = [];
						}
						if (indexToText[tokenTypeIndex].length < 3) {
							indexToText[tokenTypeIndex].push(tokenText);
						}

						// Calculate relative position within the code block
						const relativeLine = line - rangeStartLine;
						const codeBlockStartChar = relativeLine === 0 ? range.start.character : 0;
						const relativeStartChar = Math.max(0, startChar - codeBlockStartChar);
						const relativeEndChar = relativeStartChar + tokenText.length;

						tokens.push({
							text: tokenText,
							type: tokenType,
							modifiers: activeModifiers,
							line: relativeLine,
							startChar: relativeStartChar,
							endChar: relativeEndChar
						});
					}
				}
			}
		}

		// Debug output to output channel
		this.outputChannel.appendLine(`Token type indices used: ${Array.from(seenIndices).sort((a, b) => a - b).join(', ')}`);
		this.outputChannel.appendLine(`Sample texts per index: ${JSON.stringify(indexToText)}`);
		const typeCounts: { [key: string]: number } = {};
		tokens.forEach(t => {
			typeCounts[t.type] = (typeCounts[t.type] || 0) + 1;
		});
		this.outputChannel.appendLine(`Final token type distribution: ${JSON.stringify(typeCounts)}`);

		return tokens;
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
		return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>Bookmarks Code View</title>
	<style>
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

	private getHtml(codeBlocks: Array<{ bookmark: Bookmark; fileName: string; tokens: Token[] }>): string {
		let html = `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>Bookmarks Code View</title>
	<style>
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
		}
		.bookmark-section {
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
		}
		.code-block.expanded {
			display: block;
		}
		.code-content {
			overflow-x: auto;
		}
		.code-line {
			display: flex;
			font-family: var(--vscode-editor-font-family);
			font-size: var(--vscode-editor-font-size);
			line-height: var(--vscode-editor-line-height);
		}
		.line-number {
			width: 50px;
			padding: 0 16px 0 10px;
			text-align: right;
			color: var(--vscode-editorLineNumber-foreground);
			user-select: none;
			flex-shrink: 0;
		}
		.line-content {
			flex: 1;
			padding-left: 16px;
			padding-right: 16px;
			white-space: pre;
		}
		.code-line:hover .line-content {
			background-color: var(--vscode-editor-lineHighlightBackground);
		}
		/* Token colors - VS Code Dark+ theme */
		.token-class { color: #4ec9b0; }
		.token-enum { color: #4ec9b0; }
		.token-interface { color: #4ec9b0; }
		.token-namespace { color: #4ec9b0; }
		.token-typeParameter { color: #4ec9b0; }
		.token-type { color: #4ec9b0; }
		.token-parameter { color: #9cdcfe; }
		.token-variable { color: #9cdcfe; }
		.token-property { color: #9cdcfe; }
		.token-enumMember { color: #b5cea8; }
		.token-event { color: #dcdcaa; }
		.token-function { color: #dcdcaa; }
		.token-method { color: #dcdcaa; }
		.token-macro { color: #569cd6; }
		.token-keyword { color: #569cd6; font-weight: bold; }
		.token-modifier { color: #569cd6; }
		.token-comment { color: #6a9955; font-style: italic; }
		.token-string { color: #ce9178; }
		.token-number { color: #b5cea8; }
		.token-regexp { color: #d16969; }
		.token-operator { color: #d4d4d4; }
		/* Modifier styles - constants should be different color */
		.token-readonly { color: #4fc1ff; }
		.token-static { font-style: italic; }
		.token-constant { color: #4fc1ff; }
		/* Variable with readonly/constant modifier */
		.token-variable.token-readonly,
		.token-variable.token-constant { color: #4fc1ff; }
		.token-property.token-readonly,
		.token-property.token-constant { color: #4fc1ff; }
	</style>
</head>
<body>`;

		let sectionIndex = 0;
		for (const block of codeBlocks) {
			const startLine = block.bookmark.range.start.line + 1;
			const lines = block.bookmark.code.split('\n');

			// Build HTML for each line with tokens
			const lineHtmls: string[] = [];
			for (let i = 0; i < lines.length; i++) {
				const line = lines[i];
				const lineTokens = block.tokens.filter(t => t.line === i);
				
				let lineHtml = '';
				let lastEnd = 0;

				// Sort tokens by position
				lineTokens.sort((a, b) => a.startChar - b.startChar);

				for (const token of lineTokens) {
					// Text before token
					if (token.startChar > lastEnd) {
						lineHtml += this.escapeHtml(line.substring(lastEnd, token.startChar));
					}
					
					// Token with class - include modifiers in class name
					const modifierClasses = token.modifiers.map(m => `token-${m}`).join(' ');
					const tokenClass = `token-${token.type}${modifierClasses ? ' ' + modifierClasses : ''}`;
					lineHtml += `<span class="${tokenClass}">${this.escapeHtml(token.text)}</span>`;
					
					lastEnd = token.endChar;
				}

				// Remaining text
				if (lastEnd < line.length) {
					lineHtml += this.escapeHtml(line.substring(lastEnd));
				}

				// If no tokens, just escape the line
				if (lineTokens.length === 0) {
					lineHtml = this.escapeHtml(line);
				}

				const displayLineNum = startLine + i;
				lineHtmls.push(`<div class="code-line"><span class="line-number">${displayLineNum}</span><span class="line-content">${lineHtml || ' '}</span></div>`);
			}

			html += `
	<div class="bookmark-section">
		<div class="bookmark-header expanded" onclick="toggleSection(${sectionIndex})">
			<span class="icon">▶</span>
			<span class="bookmark-title">${this.escapeHtml(block.bookmark.symbolName)}</span>
			<span class="bookmark-location">
				<a href="#" onclick="event.stopPropagation(); openBookmark('${block.bookmark.id}'); return false;">
					${this.escapeHtml(block.fileName)}:${block.bookmark.lineNumber}
				</a>
			</span>
		</div>
		<div class="code-block expanded" id="section-${sectionIndex}">
			<div class="code-content">
				${lineHtmls.join('\n')}
			</div>
		</div>
	</div>`;
			sectionIndex++;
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
				vscode.postMessage({command: 'openBookmark', bookmarkId: bookmarkId});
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
