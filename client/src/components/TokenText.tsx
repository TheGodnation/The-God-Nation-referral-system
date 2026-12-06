import { Fragment, type ReactNode } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';

// Every mention of King's Tokens can be tapped: it opens the page that explains them (/kings-tokens), decided by the founder on
// 6 December 2026. Use <TokenText text={...} /> wherever a sentence names King's Tokens. Never put it inside another link.

export const KINGS_TOKENS_PATH = '/kings-tokens';
const PATTERN = /(King['’]s Tokens?|Jetons? du Roi)/g;

export function TokenText({ text }: { text: string }) {
  const inRouter = useInRouterContext();
  if (!inRouter || !PATTERN.test(text)) return <>{text}</>;
  PATTERN.lastIndex = 0;
  const parts = text.split(PATTERN);
  return (
    <>
      {parts.map((part, i): ReactNode =>
        i % 2 === 1 ? (
          <Link key={i} to={KINGS_TOKENS_PATH} className="font-semibold text-inherit underline decoration-dotted underline-offset-2" data-testid="kings-tokens-link">
            {part}
          </Link>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}
