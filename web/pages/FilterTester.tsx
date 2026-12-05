import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FilterTestResult } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban } from '../auth.ts';
import { Button, Card, ErrorText, TextAreaField, TextField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';

function Lines({ title, lines, total, tone }: { title: string; lines: string[]; total: number; tone: string }) {
  const { t } = useTranslation();
  if (total === 0) return null;
  return (
    <details className="mt-2" open={tone === 'text-danger'}>
      <summary className="cursor-pointer text-sm">
        {title} <span className={tone}>({total})</span>
      </summary>
      <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-bg0 p-2 text-xs">{lines.join('\n')}</pre>
      {total > lines.length && (
        <p className="text-xs text-muted">{t('filterTest.firstOnly', { count: lines.length })}</p>
      )}
    </details>
  );
}

// Paste log lines, see which the jail's filter (or a regex of your own) would count as failures
export function FilterTester({ hostId, jail }: { hostId: number; jail: string }) {
  const { t } = useTranslation();
  const canTest = useCanChangeFail2ban();
  const [lines, setLines] = useState('');
  const [failregex, setFailregex] = useState('');
  const test = useMutation({
    mutationFn: () =>
      api.post<{ result: FilterTestResult }>(`/hosts/${hostId}/jails/${jail}/filter-test`, {
        lines,
        ...(failregex.trim() && { failregex: failregex.trim() }),
      }),
  });
  if (!canTest) return null;
  const result = test.data?.result;
  function submit(e: FormEvent) {
    e.preventDefault();
    test.mutate();
  }

  return (
    <Card title={t('filterTest.title')}>
      <p className="mb-3 text-sm text-muted">{t('filterTest.intro')}</p>
      <form onSubmit={submit}>
        <ErrorText>{test.error && errorText(t, test.error)}</ErrorText>
        <TextAreaField
          label={t('filterTest.lines')}
          rows={5}
          value={lines}
          onChange={(e) => setLines(e.target.value)}
          required
        />
        <TextField
          label={t('filterTest.regex')}
          hint={t('filterTest.regexHint')}
          value={failregex}
          onChange={(e) => setFailregex(e.target.value)}
          maxLength={2000}
          className="font-mono"
        />
        <Button type="submit" disabled={test.isPending || !lines.trim()}>
          {test.isPending ? t('filterTest.running') : t('filterTest.run')}
        </Button>
      </form>
      {result && (
        <div className="mt-4 text-sm">
          {result.error ? (
            <ErrorText>{result.error}</ErrorText>
          ) : (
            <>
              <p>
                <span className="font-mono text-xs text-muted">{result.filter}</span>
              </p>
              <p className="mt-1">
                {t('filterTest.summary', {
                  lines: result.lines,
                  matched: result.matched,
                  missed: result.missed,
                  ignored: result.ignored,
                })}
              </p>
              {result.regexes.some((r) => r.hits > 0) && (
                <ul className="mt-2 space-y-1">
                  {result.regexes
                    .filter((r) => r.hits > 0)
                    .map((r) => (
                      <li key={r.regex} className="break-all font-mono text-xs">
                        <span className="text-accent">[{r.hits}]</span> {r.regex}
                      </li>
                    ))}
                </ul>
              )}
              <Lines
                title={t('filterTest.matched')}
                lines={result.matchedLines}
                total={result.matched}
                tone="text-danger"
              />
              <Lines
                title={t('filterTest.missed')}
                lines={result.missedLines}
                total={result.missed}
                tone="text-muted"
              />
            </>
          )}
        </div>
      )}
    </Card>
  );
}
