import { useTranslation } from 'react-i18next';
import { errorText } from '../errors.ts';
import { ErrorText, Loading, Spinner } from './ui.tsx';

// A page's main query: a spinner while it loads (its silent retries included), its error once
// they all failed, with a spinner again while the next try runs (an agent reconnecting after a
// restart, a slow instance), so a page that is still trying does not look broken
export function QueryStatus({
  query,
  label,
}: Readonly<{ query: { isPending: boolean; isFetching: boolean; error: Error | null }; label?: string }>) {
  const { t } = useTranslation();
  if (query.error) {
    return (
      <ErrorText>
        <span className="flex items-center gap-2">
          {query.isFetching && <Spinner />}
          {errorText(t, query.error)}
          {query.isFetching && <span className="text-muted">{t('common.retrying')}</span>}
        </span>
      </ErrorText>
    );
  }
  return query.isPending ? <Loading label={label} /> : null;
}
