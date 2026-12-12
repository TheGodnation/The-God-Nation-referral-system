import { useTranslation } from 'react-i18next';
import { Avatar3D, type Sex } from '../avatar3d';

/** Sex: two boxes, Male and Female, each with its avatar (chosen at sign-up and on Edit profile). */
export function SexChoice({ value, onChange, seed, error }: { value: Sex | null; onChange: (s: Sex) => void; seed: string; error?: string | null }) {
  const { t } = useTranslation();
  return (
    <fieldset data-testid="sex-choice">
      <legend className="label">{t('sexChoice.label')}</legend>
      <div className="mt-1 grid grid-cols-2 gap-3" role="radiogroup">
        {(['MALE', 'FEMALE'] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={value === s}
            onClick={() => onChange(s)}
            className={`flex flex-col items-center gap-1.5 rounded-2xl border-2 p-3 font-bold text-brand-900 ${value === s ? 'border-brand-700 bg-brand-50' : 'border-slate-200 bg-white'}`}
            data-testid={`sex-${s.toLowerCase()}`}
          >
            <Avatar3D sex={s} seed={seed} size={56} />
            {t(s === 'MALE' ? 'sexChoice.brother' : 'sexChoice.sister')}
          </button>
        ))}
      </div>
      {error && (
        <p className="mt-1 text-xs font-medium text-red-700" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
