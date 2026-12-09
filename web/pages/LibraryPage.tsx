import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConfigTemplate, TemplatePushResult } from '../../shared/config.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { Badge, Button, Card, ConfirmButton, ErrorText, Modal, TextAreaField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';

const templatesKey = ['config', 'templates'];
const STATE_TONE = { same: 'ok', differs: 'danger', missing: 'neutral', unreachable: 'danger' } as const;

// Content and linked instances, changed together
function EditTemplate({ template, onClose }: Readonly<{ template: ConfigTemplate; onClose: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  const [content, setContent] = useState(template.content);
  const [hostIds, setHostIds] = useState(template.hosts.map((h) => h.hostId));
  const save = useMutation({
    mutationFn: () => api.put(`/config/templates/${template.id}`, { content, hostIds }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: templatesKey });
      notify('success', t('library.saved', { file: `${template.dir}/${template.name}` }));
      onClose();
    },
  });
  return (
    <div className="space-y-3 text-sm">
      <ErrorText>{save.error && errorText(t, save.error)}</ErrorText>
      <TextAreaField
        label={t('config.content')}
        hint={t(template.dir === 'jail.d' ? 'config.jailHint' : 'config.filterHint')}
        rows={16}
        spellCheck={false}
        value={content}
        onChange={(e) => setContent(e.target.value)}
      />
      <fieldset className="space-y-1">
        <legend className="mb-1 text-muted">{t('library.linked')}</legend>
        {hosts.map((h) => (
          <label key={h.id} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={hostIds.includes(h.id)}
              onChange={(e) => setHostIds(e.target.checked ? [...hostIds, h.id] : hostIds.filter((id) => id !== h.id))}
            />
            {h.name}
          </label>
        ))}
      </fieldset>
      <div className="flex gap-2">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          {t('config.save')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}

// One template: where each linked instance stands, and what to do about it
function TemplateCard({ template }: Readonly<{ template: ConfigTemplate }>) {
  const { t } = useTranslation();
  const formatDateTime = useFormatDateTime();
  const queryClient = useQueryClient();
  const canWrite = useCanChangeFail2ban('admin');
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  const nameOf = (id: number) => hosts.find((h) => h.id === id)?.name ?? `#${id}`;
  const [editing, setEditing] = useState(false);
  const [results, setResults] = useState<TemplatePushResult['results'] | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: templatesKey });
  const behind = template.hosts.filter((h) => h.state === 'differs' || h.state === 'missing').map((h) => h.hostId);
  const push = useMutation({
    mutationFn: (hostIds: number[]) =>
      api.post<TemplatePushResult>(`/config/templates/${template.id}/push`, { hostIds }),
    onSuccess: (res) => {
      setResults(res.results);
      refresh();
      const done = res.results.filter((r) => r.ok).length;
      notify(
        done === res.results.length ? 'success' : 'warning',
        t('library.pushed', { done, total: res.results.length }),
      );
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const pull = useMutation({
    mutationFn: (hostId: number) => api.post(`/config/templates/${template.id}/pull`, { hostId }),
    onSuccess: () => {
      refresh();
      notify('success', t('library.pulled'));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/config/templates/${template.id}`),
    onSuccess: refresh,
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const file = `${template.dir}/${template.name}`;

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono">{file}</span>
          <span className="text-xs font-normal text-muted">
            {t('library.updated', { time: formatDateTime(template.updatedAt) })}
          </span>
        </span>
      }
    >
      <ul className="mb-3 flex flex-wrap gap-2">
        {template.hosts.map((h) => (
          <li
            key={h.hostId}
            title={h.error ?? undefined}
            className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-sm"
          >
            <span>{nameOf(h.hostId)}</span>
            <Badge tone={STATE_TONE[h.state]}>{t(`library.state.${h.state}`)}</Badge>
            {canWrite && h.state === 'differs' && (
              <button
                type="button"
                className="text-xs text-accent hover:underline"
                disabled={pull.isPending}
                onClick={() => pull.mutate(h.hostId)}
                title={t('library.pullHint', { name: nameOf(h.hostId) })}
              >
                {t('library.pull')}
              </button>
            )}
          </li>
        ))}
        {template.hosts.length === 0 && <li className="text-sm text-muted">{t('library.noLink')}</li>}
      </ul>
      {results && (
        <ul className="mb-3 space-y-1 text-xs">
          {results
            .filter((r) => !r.ok)
            .map((r) => (
              <li key={r.hostId} className="text-danger">
                {nameOf(r.hostId)} : {r.error}
              </li>
            ))}
        </ul>
      )}
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={behind.length === 0 || push.isPending} onClick={() => push.mutate(behind)}>
            {behind.length ? t('library.push', { count: behind.length }) : t('library.upToDate')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            {t('library.edit')}
          </Button>
          <ConfirmButton
            size="sm"
            confirmLabel={t('library.removeConfirm')}
            disabled={remove.isPending}
            onConfirm={() => remove.mutate()}
          >
            {t('library.remove')}
          </ConfirmButton>
        </div>
      )}
      <Modal open={editing} title={file} onClose={() => setEditing(false)}>
        {editing && <EditTemplate template={template} onClose={() => setEditing(false)} />}
      </Modal>
    </Card>
  );
}

export function LibraryPage() {
  const { t } = useTranslation();
  const templates = useQuery({
    queryKey: templatesKey,
    queryFn: () => api.get<{ templates: ConfigTemplate[] }>('/config/templates'),
  });
  return (
    <div className="page space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">{t('library.title')}</h1>
        <Button variant="secondary" size="sm" disabled={templates.isFetching} onClick={() => templates.refetch()}>
          {t('common.refresh')}
        </Button>
      </div>
      <p className="text-sm text-muted">{t('library.intro')}</p>
      <ErrorText>{templates.error && errorText(t, templates.error)}</ErrorText>
      {templates.isPending && <p className="text-muted">{t('common.loading')}</p>}
      {templates.data?.templates.length === 0 && (
        <p className="rounded-md border border-border border-dashed p-6 text-center text-sm text-muted">
          {t('library.empty')}
        </p>
      )}
      <div className="space-y-4">
        {templates.data?.templates.map((tpl) => (
          <TemplateCard key={tpl.id} template={tpl} />
        ))}
      </div>
    </div>
  );
}
