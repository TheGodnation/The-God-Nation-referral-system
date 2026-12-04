import { useEffect, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { loadPdfJs } from '../../lib/loadPdfJs';
import { blobBytes, saveFile } from '../../lib/offlineStore';

// Opens a PDF from a chat right inside the app, page after page, like
// WhatsApp's viewer — phones often can't show a PDF link themselves and just
// download it. Pages are drawn only when they come near the screen and are
// let go again when far away, so a 70-page PDF doesn't fill the phone's
// memory. If the PDF can't be opened here, a button opens it the phone's own
// way instead. Once viewed, a chat PDF is kept on the phone (`keep`), like
// WhatsApp's downloaded documents, and opens from there next time (`data`),
// even without internet.
/** The path inside the app when a link points to our own site (this app's address or thegodnationacademy.org), else null. */
export function ownPath(url: string): string | null {
  try {
    const u = new URL(url, window.location.href);
    const host = u.hostname.replace(/^www\./, '');
    if (u.origin !== window.location.origin && host !== 'thegodnationacademy.org') return null;
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return null;
  }
}

export function PdfPage({ pdf, number, width, aspect }: { pdf: any; number: number; width: number; aspect: number }) {
  const { t } = useTranslation();
  const inRouter = useInRouterContext();
  const holderRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  // A page that fails to draw (a weak connection, a phone short of memory) is tried again by itself a few times, then offers a tap
  // to try again, instead of staying blank for good.
  const [attempt, setAttempt] = useState(0);
  const [gaveUp, setGaveUp] = useState(false);
  // The links printed in the page (a book's "Share on WhatsApp", the giving page): tappable spots laid over the drawn page.
  const [links, setLinks] = useState<{ url: string; left: number; top: number; width: number; height: number }[]>([]);
  useEffect(() => {
    if (!near) {
      setAttempt(0);
      setGaveUp(false);
    }
  }, [near]);

  useEffect(() => {
    const el = holderRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), { rootMargin: '150% 0px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!near || !canvas || !width) return;
    let cancelled = false;
    let task: any = null;
    let retryTimer: number | undefined;
    (async () => {
      try {
        const page = await pdf.getPage(number);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (width / base.width) * Math.min(window.devicePixelRatio || 1, 2) });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        task = page.render({ canvasContext: canvas.getContext('2d')!, viewport });
        await task.promise;
        if (!cancelled) setGaveUp(false);
        try {
          const css = page.getViewport({ scale: width / base.width });
          const annots: any[] = (await page.getAnnotations?.({ intent: 'display' })) ?? [];
          const found = annots
            .filter((a) => a?.subtype === 'Link' && typeof a.url === 'string' && /^(https?:|mailto:)/i.test(a.url))
            .map((a) => {
              const [x1, y1, x2, y2] = css.convertToViewportRectangle(a.rect);
              return { url: a.url as string, left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
            });
          if (!cancelled) setLinks(found);
        } catch {
          /* no links on this page */
        }
      } catch {
        // The other pages still show. This one is tried again (after 1 s, 2 s, 4 s), then waits for a tap.
        if (cancelled) return;
        if (attempt < RETRIES) retryTimer = window.setTimeout(() => setAttempt((a) => a + 1), 1000 * 2 ** attempt);
        else setGaveUp(true);
      }
    })();
    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      task?.cancel?.();
      // Far from the screen again: free the memory.
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [near, pdf, number, width, attempt]);

  return (
    <div ref={holderRef} className="relative mx-auto bg-white shadow" style={{ width, height: Math.round(width * aspect) }}>
      <canvas ref={canvasRef} aria-label={t('reader.page', { number }) ?? ''} className="h-full w-full" />
      {near &&
        links.map((l, i) => {
          const style = { left: l.left, top: l.top, width: l.width, height: l.height };
          // A link to our own site (the giving page, a day's teaching) opens inside the app: on Android an installed app
          // cannot open a new window of itself, and the phone fell back to its home screen (found by the founder,
          // 4 December 2026). Other links (WhatsApp) still open outside.
          const own = ownPath(l.url);
          return own !== null && inRouter ? (
            <Link key={`${l.url}-${i}`} to={own} className="absolute block rounded-sm" style={style} aria-label={l.url} data-testid="pdf-link" />
          ) : (
            <a
              key={`${l.url}-${i}`}
              href={own ?? l.url}
              target={own !== null ? undefined : '_blank'}
              rel="noopener noreferrer"
              className="absolute block rounded-sm"
              style={style}
              aria-label={l.url}
              data-testid="pdf-link"
            />
          );
        })}
      {gaveUp && (
        <button
          type="button"
          onClick={() => {
            setGaveUp(false);
            setAttempt(0);
          }}
          className="-mt-16 mb-6 w-full text-center text-sm font-semibold text-emerald-700 underline"
          data-testid="pdf-page-retry"
        >
          ⟳ {t('reader.page_retry')}
        </button>
      )}
    </div>
  );
}

const MAX_KEEP_BYTES = 50 * 1024 * 1024;
const RETRIES = 3;

export function PdfViewer({
  url: remoteUrl,
  data,
  name,
  keep,
  onClose,
  onReachedEnd,
}: {
  url?: string;
  data?: Blob;
  name: string;
  keep?: { key: string; ownerId: string; meta: Record<string, unknown> };
  onClose: () => void;
  /** Called once when the reader has scrolled to the last page (a teaching's PDF counts as read then). */
  onReachedEnd?: () => void;
}) {
  const { t } = useTranslation();
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return;
    const u = URL.createObjectURL(data);
    setLocalUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [data]);
  const url = remoteUrl ?? localUrl ?? '';
  const [pdf, setPdf] = useState<any>(null);
  const [aspect, setAspect] = useState(1.414);
  const [percent, setPercent] = useState(0);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    let task: any = null;
    let doc: any = null;
    (async () => {
      try {
        const pdfjs = await loadPdfJs();
        task = pdfjs.getDocument(data ? { data: new Uint8Array(await blobBytes(data)) } : { url: remoteUrl });
        task.onProgress = (p: { loaded: number; total: number }) => {
          if (alive && p.total) setPercent(Math.min(99, Math.round((p.loaded / p.total) * 100)));
        };
        doc = await task.promise;
        if (!alive) return;
        const first = await doc.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        if (!alive) return;
        setAspect(vp.height / vp.width);
        setPdf(doc);
        if (!data && keep) {
          // Keep it on the phone for next time.
          const bytes: Uint8Array<ArrayBuffer> = await doc.getData();
          if (bytes.byteLength <= MAX_KEEP_BYTES) {
            void saveFile({ key: keep.key, ownerId: keep.ownerId, kind: 'DOC', title: name, meta: keep.meta, blob: new Blob([bytes], { type: 'application/pdf' }) });
          }
        }
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
      task?.destroy?.();
      doc?.destroy?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteUrl, data]);

  const endRef = useRef<HTMLDivElement>(null);
  const reportedEnd = useRef(false);
  useEffect(() => {
    const el = endRef.current;
    if (!pdf || !el || !onReachedEnd || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!reportedEnd.current && entries.some((e) => e.isIntersecting)) {
          reportedEnd.current = true;
          onReachedEnd();
        }
      },
      { root: listRef.current, threshold: 0.1 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [pdf, onReachedEnd]);

  useEffect(() => {
    const measure = () => setWidth(Math.min((listRef.current?.clientWidth ?? 360) - 16, 900));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  return (
    <div role="dialog" aria-modal="true" aria-label={name} className="fixed inset-0 z-50 flex flex-col bg-slate-100">
      <header className="flex items-center gap-2 bg-white px-2 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] shadow">
        <button type="button" onClick={onClose} aria-label={t('groupChat.doc_back') ?? ''} className="flex h-11 w-11 items-center justify-center text-2xl text-slate-700">
          ←
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">{name}</p>
          {pdf && <p className="text-xs text-slate-500">{t('groupChat.doc_pages', { count: pdf.numPages })}</p>}
        </div>
        {url && (
          <a href={url} target="_blank" rel="noopener" download={data ? name : undefined} className="rounded-full px-3 py-2 text-sm font-medium text-emerald-700">
            {t('groupChat.doc_download')}
          </a>
        )}
      </header>
      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto py-2">
        {failed ? (
          <div className="mx-auto mt-16 max-w-xs space-y-3 text-center" role="alert">
            <p className="text-sm text-slate-700">{t('groupChat.doc_cannot_show')}</p>
            <a href={url} target="_blank" rel="noopener" className="inline-block rounded-full bg-emerald-600 px-5 py-2 text-sm font-semibold text-white">
              {t('groupChat.doc_open_phone')}
            </a>
          </div>
        ) : !pdf ? (
          <p className="mt-16 text-center text-sm text-slate-600" role="status">
            {t('groupChat.doc_opening', { percent })}
          </p>
        ) : (
          <>
            {Array.from({ length: pdf.numPages }, (_, i) => <PdfPage key={i} pdf={pdf} number={i + 1} width={width} aspect={aspect} />)}
            <div ref={endRef} data-testid="pdf-end" className="h-2" />
          </>
        )}
      </div>
    </div>
  );
}
