import React from 'react';
import { Eye, FileText } from 'lucide-react';
import { decodeDiagramStudyUrl, type ParsedDiagramToken } from '@/utils/citationParser';

function flattenChildrenText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenChildrenText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return flattenChildrenText(node.props.children);
  }
  return '';
}

export function buildStudyMarkdownComponents(
  onOpenDiagramToken?: (token: ParsedDiagramToken) => void,
  onOpenSourceLink?: (href: string, label?: string) => void,
) {
  return {
    a: ({ href, children }: { href?: string; children?: React.ReactNode }) => {
      const diagToken = href ? decodeDiagramStudyUrl(href) : null;
      if (diagToken && onOpenDiagramToken) {
        return (
          <button
            type="button"
            onClick={() => onOpenDiagramToken(diagToken)}
            className="my-1 mr-1.5 inline-flex items-center gap-2 rounded-lg border border-[#38bdf8]/45 bg-[#38bdf8]/10 px-2.5 py-1 text-left font-sans text-xs font-medium text-[#7dd3fc] transition hover:border-[#38bdf8] hover:bg-[#38bdf8]/20"
          >
            <Eye className="h-3.5 w-3.5 shrink-0 text-[#38bdf8]" />
            <span>{children}</span>
          </button>
        );
      }

      const isExternalWeb = Boolean(href && /^https?:\/\//i.test(href));
      if (href && !isExternalWeb && onOpenSourceLink) {
        const label = flattenChildrenText(children);
        return (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenSourceLink(href, label);
            }}
            className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-[#38bdf8]/35 bg-[#38bdf8]/10 px-1.5 py-0.5 font-sans text-[12px] font-medium text-[#7dd3fc] transition hover:border-[#38bdf8] hover:bg-[#38bdf8]/20"
            title={`Open inside Socratic Viewer (${href})`}
          >
            <FileText className="h-3 w-3 shrink-0 text-[#38bdf8]" />
            <span>{children}</span>
          </button>
        );
      }

      return (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="text-[#38bdf8] underline decoration-[#38bdf8]/40 underline-offset-2 hover:text-[#7dd3fc]"
        >
          {children}
        </a>
      );
    },
  };
}
