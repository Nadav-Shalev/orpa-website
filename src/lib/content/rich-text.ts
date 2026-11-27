/**
 * Rich text: Tiptap / ProseMirror JSON restricted to an allowlist of nodes, marks, and attributes
 * (shared by server and browser code). Stored as-is, so the future Tiptap editor (ORPA-006) loads
 * and saves it without an HTML round trip. There is no raw-HTML node and no style attribute;
 * rendering goes through auto-escaping Astro components.
 *
 * Editors must normalize their output to this shape (omit null attributes, no empty text nodes).
 */
import { isValidRoutePath } from './routes';

export type BlockDirection = 'rtl' | 'ltr' | 'auto';
export type TextAlign = 'start' | 'center' | 'end';

export interface BlockAttrs {
  dir?: BlockDirection;
  textAlign?: TextAlign;
}

export type Mark =
  | { type: 'bold' }
  | { type: 'italic' }
  | { type: 'underline' }
  | { type: 'link'; attrs: { href: string } };

export interface TextNode {
  type: 'text';
  text: string;
  marks?: Mark[];
}
export interface HardBreakNode {
  type: 'hardBreak';
}
export type InlineNode = TextNode | HardBreakNode;

export interface ParagraphNode {
  type: 'paragraph';
  attrs?: BlockAttrs;
  content?: InlineNode[];
}
export interface HeadingNode {
  type: 'heading';
  attrs: BlockAttrs & { level: 2 | 3 | 4 };
  content?: InlineNode[];
}
export interface ListItemNode {
  type: 'listItem';
  content: BlockNode[];
}
export interface BulletListNode {
  type: 'bulletList';
  attrs?: Pick<BlockAttrs, 'dir'>;
  content: ListItemNode[];
}
export interface OrderedListNode {
  type: 'orderedList';
  attrs?: Pick<BlockAttrs, 'dir'> & { start?: number };
  content: ListItemNode[];
}
export interface BlockquoteNode {
  type: 'blockquote';
  attrs?: Pick<BlockAttrs, 'dir'>;
  content: BlockNode[];
}
export interface HorizontalRuleNode {
  type: 'horizontalRule';
}
/** An image from the media library (`media_assets.id`). Publishing is gated (see schema.ts). */
export interface ImageNode {
  type: 'image';
  attrs: { mediaId: string; alt?: string; caption?: string };
}

export type BlockNode =
  | ParagraphNode
  | HeadingNode
  | BulletListNode
  | OrderedListNode
  | BlockquoteNode
  | HorizontalRuleNode
  | ImageNode;

export interface RichTextDoc {
  type: 'doc';
  content: BlockNode[];
}

export const richTextLimits = {
  maxDepth: 12,
  maxNodes: 10_000,
  maxTextLength: 20_000,
  maxHrefLength: 2048,
  maxAltLength: 300,
  maxCaptionLength: 300,
} as const;

/** Identifier format for references inside content (media, documents, categories, sections). */
export const contentIdPattern = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Allowed link targets: absolute http(s) URLs with a host, `mailto:`, `tel:`, or an internal CMS
 * route path (`/he/...`, `/en/...`). Everything else — `javascript:`, `data:`, protocol-relative
 * `//host`, relative paths — is rejected.
 */
export function isSafeHref(href: string): boolean {
  if (href.length === 0 || href.length > richTextLimits.maxHrefLength) return false;
  for (const char of href) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || /\s/.test(char)) return false;
  }
  if (href.startsWith('/')) return !href.startsWith('//') && isValidRoutePath(href);
  if (/^mailto:[^@]+@[^@]+$/i.test(href)) return true;
  if (/^tel:\+?[0-9()\-.]{3,32}$/i.test(href)) return true;
  if (!/^https?:\/\//i.test(href)) return false;
  try {
    const url = new URL(href);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '';
  } catch {
    return false;
  }
}

export interface ContentIssue {
  /** Location in the content, e.g. `body.content.0.content.1.marks.0.attrs.href`. */
  path: (string | number)[];
  /** Stable machine-readable code (never contains user content). */
  code: string;
}

type Path = (string | number)[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const blockTypes = new Set([
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'blockquote',
  'horizontalRule',
  'image',
]);

class RichTextValidator {
  readonly issues: ContentIssue[] = [];
  private nodes = 0;

  private fail(path: Path, code: string): void {
    // Report a bounded number of issues: enough to locate problems, not a flood.
    if (this.issues.length < 50) this.issues.push({ path, code });
  }

  /** Exact keys: everything in `allowed` is optional, anything else is an error. */
  private keys(node: Record<string, unknown>, allowed: readonly string[], path: Path): void {
    for (const key of Object.keys(node)) {
      if (!allowed.includes(key)) this.fail([...path, key], 'unrecognized_key');
    }
  }

  private count(path: Path, depth: number): boolean {
    this.nodes += 1;
    if (this.nodes > richTextLimits.maxNodes) {
      this.fail(path, 'too_many_nodes');
      return false;
    }
    if (depth > richTextLimits.maxDepth) {
      this.fail(path, 'too_deep');
      return false;
    }
    return true;
  }

  private blockAttrs(
    value: unknown,
    path: Path,
    allowed: readonly ('dir' | 'textAlign')[],
    extra: readonly string[] = [],
  ): Record<string, unknown> | null {
    if (value === undefined) return null;
    if (!isRecord(value)) {
      this.fail(path, 'invalid_type');
      return null;
    }
    this.keys(value, [...allowed, ...extra], path);
    if (value.dir !== undefined && !['rtl', 'ltr', 'auto'].includes(value.dir as string)) {
      this.fail([...path, 'dir'], 'invalid_value');
    }
    if (
      value.textAlign !== undefined &&
      !['start', 'center', 'end'].includes(value.textAlign as string)
    ) {
      this.fail([...path, 'textAlign'], 'invalid_value');
    }
    return value;
  }

  private children(
    node: Record<string, unknown>,
    path: Path,
    required: boolean,
    each: (child: unknown, path: Path) => void,
  ): void {
    const content = node.content;
    if (content === undefined) {
      if (required) this.fail([...path, 'content'], 'required');
      return;
    }
    if (!Array.isArray(content)) {
      this.fail([...path, 'content'], 'invalid_type');
      return;
    }
    if (required && content.length === 0) this.fail([...path, 'content'], 'too_small');
    content.forEach((child, index) => each(child, [...path, 'content', index]));
  }

  private mark(value: unknown, path: Path, seen: Set<string>): void {
    if (!isRecord(value) || typeof value.type !== 'string') {
      this.fail(path, 'invalid_type');
      return;
    }
    if (seen.has(value.type)) this.fail(path, 'duplicate_mark');
    seen.add(value.type);
    switch (value.type) {
      case 'bold':
      case 'italic':
      case 'underline':
        this.keys(value, ['type'], path);
        return;
      case 'link': {
        this.keys(value, ['type', 'attrs'], path);
        const attrs = value.attrs;
        if (!isRecord(attrs)) {
          this.fail([...path, 'attrs'], 'invalid_type');
          return;
        }
        this.keys(attrs, ['href'], [...path, 'attrs']);
        if (typeof attrs.href !== 'string' || !isSafeHref(attrs.href)) {
          this.fail([...path, 'attrs', 'href'], 'unsafe_href');
        }
        return;
      }
      default:
        this.fail([...path, 'type'], 'unknown_mark');
    }
  }

  private inline(value: unknown, path: Path, depth: number): void {
    if (!this.count(path, depth)) return;
    if (!isRecord(value) || typeof value.type !== 'string') {
      this.fail(path, 'invalid_type');
      return;
    }
    if (value.type === 'hardBreak') {
      this.keys(value, ['type'], path);
      return;
    }
    if (value.type !== 'text') {
      this.fail([...path, 'type'], 'unknown_node');
      return;
    }
    this.keys(value, ['type', 'text', 'marks'], path);
    if (typeof value.text !== 'string' || value.text.length === 0) {
      this.fail([...path, 'text'], 'invalid_text');
    } else if (value.text.length > richTextLimits.maxTextLength) {
      this.fail([...path, 'text'], 'too_big');
    }
    if (value.marks !== undefined) {
      if (!Array.isArray(value.marks)) {
        this.fail([...path, 'marks'], 'invalid_type');
        return;
      }
      const seen = new Set<string>();
      value.marks.forEach((mark, index) => this.mark(mark, [...path, 'marks', index], seen));
    }
  }

  private optionalString(value: unknown, path: Path, max: number): void {
    if (value === undefined) return;
    if (typeof value !== 'string') this.fail(path, 'invalid_type');
    else if (value.length > max) this.fail(path, 'too_big');
  }

  block(value: unknown, path: Path, depth: number): void {
    if (!this.count(path, depth)) return;
    if (!isRecord(value) || typeof value.type !== 'string') {
      this.fail(path, 'invalid_type');
      return;
    }
    if (!blockTypes.has(value.type)) {
      this.fail([...path, 'type'], 'unknown_node');
      return;
    }
    const inlineChildren = () =>
      this.children(value, path, false, (child, childPath) =>
        this.inline(child, childPath, depth + 1),
      );
    const blockChildren = () =>
      this.children(value, path, true, (child, childPath) =>
        this.block(child, childPath, depth + 1),
      );

    switch (value.type) {
      case 'paragraph':
        this.keys(value, ['type', 'attrs', 'content'], path);
        this.blockAttrs(value.attrs, [...path, 'attrs'], ['dir', 'textAlign']);
        inlineChildren();
        return;
      case 'heading': {
        this.keys(value, ['type', 'attrs', 'content'], path);
        const attrs = this.blockAttrs(
          value.attrs,
          [...path, 'attrs'],
          ['dir', 'textAlign'],
          ['level'],
        );
        if (!attrs || ![2, 3, 4].includes(attrs.level as number)) {
          this.fail([...path, 'attrs', 'level'], 'invalid_value');
        }
        inlineChildren();
        return;
      }
      case 'bulletList':
      case 'orderedList': {
        this.keys(value, ['type', 'attrs', 'content'], path);
        const extra = value.type === 'orderedList' ? ['start'] : [];
        const attrs = this.blockAttrs(value.attrs, [...path, 'attrs'], ['dir'], extra);
        if (
          attrs?.start !== undefined &&
          !(Number.isInteger(attrs.start) && (attrs.start as number) >= 1)
        ) {
          this.fail([...path, 'attrs', 'start'], 'invalid_value');
        }
        this.children(value, path, true, (child, childPath) => {
          if (!this.count(childPath, depth + 1)) return;
          if (!isRecord(child) || child.type !== 'listItem') {
            this.fail(childPath, 'invalid_list_item');
            return;
          }
          this.keys(child, ['type', 'content'], childPath);
          this.children(child, childPath, true, (grandchild, grandchildPath) =>
            this.block(grandchild, grandchildPath, depth + 2),
          );
        });
        return;
      }
      case 'blockquote':
        this.keys(value, ['type', 'attrs', 'content'], path);
        this.blockAttrs(value.attrs, [...path, 'attrs'], ['dir']);
        blockChildren();
        return;
      case 'horizontalRule':
        this.keys(value, ['type'], path);
        return;
      case 'image': {
        this.keys(value, ['type', 'attrs'], path);
        const attrs = value.attrs;
        if (!isRecord(attrs)) {
          this.fail([...path, 'attrs'], 'invalid_type');
          return;
        }
        this.keys(attrs, ['mediaId', 'alt', 'caption'], [...path, 'attrs']);
        if (typeof attrs.mediaId !== 'string' || !contentIdPattern.test(attrs.mediaId)) {
          this.fail([...path, 'attrs', 'mediaId'], 'invalid_id');
        }
        this.optionalString(attrs.alt, [...path, 'attrs', 'alt'], richTextLimits.maxAltLength);
        this.optionalString(
          attrs.caption,
          [...path, 'attrs', 'caption'],
          richTextLimits.maxCaptionLength,
        );
        return;
      }
    }
  }
}

/** Structural validation of a rich-text document. Returns issues relative to the document. */
export function validateRichText(value: unknown): ContentIssue[] {
  const validator = new RichTextValidator();
  if (!isRecord(value)) return [{ path: [], code: 'invalid_type' }];
  for (const key of Object.keys(value)) {
    if (key !== 'type' && key !== 'content')
      validator.issues.push({ path: [key], code: 'unrecognized_key' });
  }
  if (value.type !== 'doc') validator.issues.push({ path: ['type'], code: 'invalid_value' });
  if (!Array.isArray(value.content)) {
    validator.issues.push({ path: ['content'], code: 'invalid_type' });
    return validator.issues;
  }
  value.content.forEach((block, index) => validator.block(block, ['content', index], 1));
  return validator.issues;
}

/** Whether a document has any visible text (used by publish-level checks). */
export function hasText(doc: RichTextDoc): boolean {
  const visit = (nodes: readonly unknown[]): boolean =>
    nodes.some((node) => {
      if (!isRecord(node)) return false;
      if (node.type === 'text') return typeof node.text === 'string' && node.text.trim() !== '';
      return Array.isArray(node.content) && visit(node.content);
    });
  return visit(doc.content);
}

/** Every media id referenced by image nodes, with its path inside the document. */
export function richTextMediaRefs(doc: RichTextDoc): { mediaId: string; path: Path }[] {
  const refs: { mediaId: string; path: Path }[] = [];
  const visit = (nodes: readonly BlockNode[], path: Path) => {
    nodes.forEach((node, index) => {
      const nodePath = [...path, index];
      if (node.type === 'image')
        refs.push({ mediaId: node.attrs.mediaId, path: [...nodePath, 'attrs', 'mediaId'] });
      else if (node.type === 'bulletList' || node.type === 'orderedList') {
        node.content.forEach((item, itemIndex) =>
          visit(item.content, [...nodePath, 'content', itemIndex, 'content']),
        );
      } else if (node.type === 'blockquote') visit(node.content, [...nodePath, 'content']);
    });
  };
  visit(doc.content, ['content']);
  return refs;
}
