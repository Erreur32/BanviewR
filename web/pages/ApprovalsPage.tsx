import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ApprovalRow, ApprovalStatus } from '../../shared/approvals.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { Badge, Button, Card, ErrorText, Table } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { notify } from '../stores/notificationStore.ts';

export const approvalsKey = (pending: boolean) => ['approvals', pending];
const REFRESH_MS = 15_000;

const STATUS_TONE: Record<ApprovalStatus, 'neutral' | 'ok' | 'danger' | 'accent'> = {
  pending: 'accent',
  approved: 'ok',
  refused: 'neutral',
  expired: 'neutral',
  failed: 'danger',
};

// What was asked: "ban 203.0.113.7 in sshd" or "stop sshd"
function Change({ row }: { row: ApprovalRow }) {
  const { t } = useTranslation();
  return (
    <span>
      <span className="font-semibold">{t(`approvals.action.${row.action}`)}</span>{' '}
      {row.target ? (
        <>
          <span className="font-mono">{row.target}</span>{' '}
          {row.action === 'block' ? t('approvals.inManualList') : t('approvals.inJail', { jail: row.jail })}
        </>
      ) : (
        <span className="font-mono">{row.jail}</span>
      )}
    </span>
  );
}

function PendingRow({ row }: { row: ApprovalRow }) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const queryClient = useQueryClient();
  const canDecide = useCanChangeFail2ban();
  const decide = useMutation({
    mutationFn: (verb: 'approve' | 'refuse') => api.post(`/approvals/${row.id}/${verb}`),
    onSuccess: (_, verb) => notify('success', t(verb === 'approve' ? 'approvals.approved' : 'approvals.refused')),
    onError: (err: Error) => notify('error', errorText(t, err)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['approvals'] }),
  });
  return (
    <tr>
      <td>
        <Change row={row} />
        {/* The model's own words: shown as text to read, quoted */}
        {row.reason && <p className="max-w-xl whitespace-normal text-xs text-muted">« {row.reason} »</p>}
      </td>
      <td>{row.hostName}</td>
      <td className="font-mono text-xs">{row.tokenName}</td>
      <td className="text-muted">{formatDate(row.createdAt)}</td>
      <td className="text-muted">{formatDate(row.expiresAt)}</td>
      <td>
        {canDecide && (
          <div className="flex justify-end gap-2">
            <Button size="sm" onClick={() => decide.mutate('approve')} disabled={decide.isPending}>
              {t('approvals.approve')}
            </Button>
            <Button size="sm" variant="danger" onClick={() => decide.mutate('refuse')} disabled={decide.isPending}>
              {t('approvals.refuse')}
            </Button>
          </div>
        )}
      </td>
    </tr>
  );
}

export function ApprovalsPage() {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const pending = useQuery({
    queryKey: approvalsKey(true),
    queryFn: () => api.get<{ approvals: ApprovalRow[] }>('/approvals'),
    refetchInterval: REFRESH_MS,
  });
  const history = useQuery({
    queryKey: approvalsKey(false),
    queryFn: () => api.get<{ approvals: ApprovalRow[] }>('/approvals?pending=false'),
    refetchInterval: REFRESH_MS,
  });
  const waiting = pending.data?.approvals ?? [];
  const decided = (history.data?.approvals ?? []).filter((a) => a.status !== 'pending');

  return (
    <div className="page space-y-4">
      <h1 className="text-xl font-semibold">{t('approvals.title')}</h1>
      <p className="text-sm text-muted">{t('approvals.intro')}</p>
      <ErrorText>{(pending.error ?? history.error) && errorText(t, pending.error ?? history.error)}</ErrorText>

      <Card title={t('approvals.pendingTitle')}>
        {waiting.length === 0 ? (
          <p className="text-sm text-muted">{t('approvals.none')}</p>
        ) : (
          <Table
            columns={[
              t('approvals.change'),
              t('approvals.instance'),
              t('approvals.token'),
              t('approvals.askedAt'),
              t('approvals.expiresAt'),
              '',
            ]}
          >
            {waiting.map((row) => (
              <PendingRow key={row.id} row={row} />
            ))}
          </Table>
        )}
      </Card>

      {decided.length > 0 && (
        <Card title={t('approvals.historyTitle')}>
          <Table
            columns={[
              t('approvals.change'),
              t('approvals.instance'),
              t('approvals.token'),
              t('approvals.askedAt'),
              t('approvals.status'),
              t('approvals.decidedBy'),
            ]}
          >
            {decided.map((row) => (
              <tr key={row.id}>
                <td>
                  <Change row={row} />
                </td>
                <td>{row.hostName}</td>
                <td className="font-mono text-xs">{row.tokenName}</td>
                <td className="text-muted">{formatDate(row.createdAt)}</td>
                <td>
                  <Badge tone={STATUS_TONE[row.status]}>{t(`approvals.statuses.${row.status}`)}</Badge>
                  {row.error && <p className="max-w-md whitespace-normal text-xs text-danger">{row.error}</p>}
                </td>
                <td className="text-muted">
                  {row.decidedBy ?? ''} {row.decidedAt && formatDate(row.decidedAt)}
                </td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  );
}
