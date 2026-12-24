import tw from "@styled-cva/react";
import { marked } from "marked";
import { isValidElement, memo, useId, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { ChartFence } from "./chart-fence";
import { CodeBlock, CodeBlockCode } from "./code-block";
import { MermaidDiagram } from "./on-demand";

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

type FencedCodeProps = { className?: string; children?: string };

const FencedCode = ({ className, children: code = "" }: FencedCodeProps) => {
  const language = extractLanguage(className);

  if (language === "mermaid") return <MermaidDiagram code={code} />;
  if (language === "chart") return <ChartFence source={code} />;
  return (
    <CodeBlock className={className}>
      <CodeBlockCode code={code} language={language} />
    </CodeBlock>
  );
};

// Only a block has a `pre` around its `code`. Line numbers cannot tell the two
// apart: inline code may wrap over two lines, and a block may have only one.
const INITIAL_COMPONENTS: Partial<Components> = {
  code: ({ node: _node, ...props }) => <StyledCode {...props} />,
  pre: ({ children }) =>
    isValidElement<FencedCodeProps>(children) ? (
      <FencedCode {...children.props} />
    ) : (
      <pre>{children}</pre>
    ),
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
