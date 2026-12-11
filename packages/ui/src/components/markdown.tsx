import tw from "@styled-cva/react";
import { marked } from "marked";
import { memo, useId, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { ChartFence } from "./chart-fence";
import { CodeBlock, CodeBlockCode } from "./code-block";
import { MermaidDiagram } from "./mermaid-diagram";

/** Element overrides, merged over the defaults (code, mermaid, charts). */
export type MarkdownComponents = Partial<Components>;

export type MarkdownProps = {
  children: string;
  id?: string;
  className?: string;
  components?: MarkdownComponents;
};

function parseMarkdownIntoBlocks(markdown: string): string[] {
  const tokens = marked.lexer(markdown);
  return tokens.map((token) => token.raw);
}

function extractLanguage(className?: string): string {
  if (!className) return "plaintext";
  const match = className.match(/language-(\w+)/);
  return match?.[1] ? match[1] : "plaintext";
}

const StyledCode = tw.code`rounded bg-muted px-1 py-0.5 font-mono text-[0.875em] font-normal`;

const INITIAL_COMPONENTS: Partial<Components> = {
  code: function CodeComponent({ className, children, ...props }) {
    const isInline =
      !props.node?.position?.start.line ||
      props.node?.position?.start.line === props.node?.position?.end.line;

    if (isInline) {
      return (
        <StyledCode className={className} {...props}>
          {children}
        </StyledCode>
      );
    }

    const language = extractLanguage(className);

    if (language === "mermaid") {
      return <MermaidDiagram code={(children as string) ?? ""} />;
    }
    if (language === "chart") {
      return <ChartFence source={(children as string) ?? ""} />;
    }
    return (
      <CodeBlock className={className}>
        <CodeBlockCode code={children as string} language={language} />
      </CodeBlock>
    );
  },
  pre: function PreComponent({ children }) {
    return <>{children}</>;
  },
};

type MarkdownBlockProps = {
  content: string;
  components?: Partial<Components>;
};

const MemoizedMarkdownBlock = memo(
  function MarkdownBlock({
    content,
    components = INITIAL_COMPONENTS,
  }: MarkdownBlockProps) {
    return (
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        components={components}
      >
        {content}
      </ReactMarkdown>
    );
  },
  function propsAreEqual(prevProps, nextProps) {
    return prevProps.content === nextProps.content;
  },
);

MemoizedMarkdownBlock.displayName = "MemoizedMarkdownBlock";

const StyledMarkdownContainer = tw.div`typeset`;

function MarkdownComponent({
  children,
  id,
  className,
  components: overrides,
}: MarkdownProps) {
  const generatedId = useId();
  const blockId = id ?? generatedId;
  const blocks = useMemo(() => parseMarkdownIntoBlocks(children), [children]);
  const components = useMemo(
    () =>
      overrides ? { ...INITIAL_COMPONENTS, ...overrides } : INITIAL_COMPONENTS,
    [overrides],
  );

  return (
    <StyledMarkdownContainer className={className}>
      {blocks.map((block, index) => (
        <MemoizedMarkdownBlock
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks are positionally stable and re-parsed only when content changes
          key={`${blockId}-block-${index}`}
          content={block}
          components={components}
        />
      ))}
    </StyledMarkdownContainer>
  );
}

const Markdown = memo(MarkdownComponent);
Markdown.displayName = "Markdown";

export { Markdown };
