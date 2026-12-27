import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ScriptureQuiz } from '../components/chat/ScriptureQuiz';
import { PageShell } from '../components/PageShell';

// The three questions of a scripture teaching at their own address: the phone app's chat opens them from the card.
export function MemberScriptureQuizPage() {
  const { turnId = '' } = useParams();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  return (
    <PageShell minimal>
      <section className="mx-auto max-w-md px-4 py-6">
        <div className="card overflow-hidden !p-0">
          <ScriptureQuiz turnId={turnId} heardAlready={query.get('heard') === '1'} onClose={() => (window.history.length > 1 ? navigate(-1) : navigate('/member/chats', { replace: true }))} />
        </div>
      </section>
    </PageShell>
  );
}
