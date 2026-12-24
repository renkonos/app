import { Button } from "@renkonos/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import pdfWorkerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerSrc;

type ArtifactPdfViewProps = {
  /** Raw-file serve URL (`/api/artifacts/:id/original?workspace=…`). */
  url: string;
};

/**
 * Renders the artifact's persisted original PDF (#197) via react-pdf,
 * one page at a time with pager controls. Default export so the detail
 * route can `React.lazy` it — pdfjs is heavy and most artifacts aren't
 * PDFs.
 */
export default function ArtifactPdfView({ url }: ArtifactPdfViewProps) {
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [error, setError] = useState<string | null>(null);

  return error ? (
    <p className="text-sm text-destructive">
      Failed to load PDF: {error}. Use “Download original” instead.
    </p>
  ) : (
    <div className="space-y-3">
      <div className="max-h-[600px] overflow-auto rounded-md border border-border/60 bg-muted/10">
        {/* With suspense on, a load error is thrown and takes the page down. */}
        <Document
          file={url}
          suspense={false}
          onLoadSuccess={({ numPages }) => setPageCount(numPages)}
          onLoadError={(e) => setError(e.message)}
          loading={
            <p className="p-4 text-sm text-muted-foreground">Loading PDF…</p>
          }
        >
          <Page
            pageNumber={pageNumber}
            suspense={false}
            renderAnnotationLayer={false}
            width={760}
          />
        </Document>
      </div>
      {pageCount !== null && pageCount > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPageNumber((n) => Math.max(1, n - 1))}
            disabled={pageNumber <= 1}
            aria-label="Previous page"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <span className="text-sm text-muted-foreground tabular-nums">
            Page {pageNumber} of {pageCount}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPageNumber((n) => Math.min(pageCount, n + 1))}
            disabled={pageNumber >= pageCount}
            aria-label="Next page"
          >
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
      )}
    </div>
  );
}
