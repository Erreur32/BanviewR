import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConfigTemplate, TemplatePushResult } from '../../shared/config.ts';
import { api } from '../api.ts';
import { useCanChangeFail2ban, useFormatDateTime } from '../auth.ts';
import { NavIcon } from '../components/NavIcon.tsx';
import { Button, ConfirmButton, ErrorText, Modal, TextAreaField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';
import { hostsQuery } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';
import {
  CARD_GRID,
  CardField,
  CheckList,
  GroupsSection,
  groupsQuery,
  MachinesSection,
  Reason,
} from './LibraryMachines.tsx';

const templatesKey = ['config', 'templates'];
const STATE_DOT = {
  same: 'bg-ok',
  differs: 'bg-danger',
  missing: 'bg-muted',
  incompatible: 'bg-danger ring-2 ring-danger/40',
  unreachable: 'bg-warn',
} as const;

// Content and linked instances, changed together
function EditTemplate({ template, onClose }: Readonly<{ template: ConfigTemplate; onClose: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  const [content, setContent] = useState(template.content);
  const groups = useQuery(groupsQuery).data?.groups ?? [];
  const [hostIds, setHostIds] = useState(template.hostIds);
  const [groupIds, setGroupIds] = useState(template.groupIds);
  const save = useMutation({
    mutationFn: () => api.put(`/config/templates/${template.id}`, { content, hostIds, groupIds }),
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
        rows={20}
        spellCheck={false}
        value={content}
        onChange={(e) => setContent(e.target.value)}
      />
      <CheckList legend={t('library.linked')} items={hosts} value={hostIds} onChange={setHostIds} />
      {groups.length > 0 && (
        <CheckList
          legend={t('library.linkedGroups')}
          items={groups.map((g) => ({ ...g, note: `(${g.hostIds.length})` }))}
          value={groupIds}
          onChange={setGroupIds}
        />
      )}
      <div className="flex gap-2">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          {t('library.save')}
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
  const groups = useQuery(groupsQuery).data?.groups ?? [];
  const viaGroups = groups.filter((g) => template.groupIds.includes(g.id)).map((g) => g.name);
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
    <section className="flex flex-col gap-2 rounded-md border border-border bg-bg1 p-3">
      <div className="flex min-h-8 items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-mono text-sm font-semibold" title={file}>
            {template.name.replace(/\.local$/, '')}
          </p>
          <p className="text-xs text-muted">{t('library.updated', { time: formatDateTime(template.updatedAt) })}</p>
        </div>
        {canWrite && (
          <div className="flex shrink-0 gap-1">
            {behind.length > 0 && (
              <Button
                size="icon"
                aria-label={t('library.push', { count: behind.length })}
                title={t('library.push', { count: behind.length })}
                disabled={push.isPending}
                onClick={() => push.mutate(behind)}
              >
                <NavIcon name="download" />
              </Button>
            )}
            <Button
              size="icon"
              variant="secondary"
              aria-label={t('library.edit')}
              title={t('library.edit')}
              onClick={() => setEditing(true)}
            >
              <NavIcon name="edit" />
            </Button>
            <ConfirmButton
              size="icon"
              aria-label={t('library.remove')}
              title={t('library.remove')}
              confirmLabel={t('library.removeConfirm')}
              disabled={remove.isPending}
              onConfirm={() => remove.mutate()}
            >
              <NavIcon name="trash" />
            </ConfirmButton>
          </div>
        )}
      </div>
      <dl className="space-y-1.5">
        {/* One chip per linked instance: a coloured dot says how its copy compares, the word only when not the same */}
        <CardField label={t('library.instances')}>
          <ul className="flex flex-wrap gap-1">
            {template.hosts.map((h) => (
              <li
                key={h.hostId}
                title={[t(`library.state.${h.state}`), h.error].filter(Boolean).join(' : ')}
                className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs"
              >
                <span aria-hidden="true" className={`size-2 rounded-full ${STATE_DOT[h.state]}`} />
                {nameOf(h.hostId)}
                {h.state !== 'same' && <span className="text-muted">{t(`library.state.${h.state}`)}</span>}
                {canWrite && h.state === 'differs' && (
                  <button
                    type="button"
                    className="text-accent hover:underline"
                    disabled={pull.isPending}
                    onClick={() => pull.mutate(h.hostId)}
                    title={t('library.pullHint', { name: nameOf(h.hostId) })}
                  >
                    {t('library.pull')}
                  </button>
                )}
              </li>
            ))}
            {template.hosts.length === 0 && <li className="text-muted">{t('library.noLink')}</li>}
          </ul>
        </CardField>
        {viaGroups.length > 0 && <CardField label={t('library.groupsLabel')}>{viaGroups.join(', ')}</CardField>}
      </dl>
      {template.hosts
        .filter((h) => h.state === 'incompatible')
        .map((h) => (
          <Reason key={h.hostId} label={nameOf(h.hostId)}>
            {h.error}
          </Reason>
        ))}
      {results
        ?.filter((r) => !r.ok)
        .map((r) => (
          <Reason key={r.hostId} label={nameOf(r.hostId)}>
            {r.error}
          </Reason>
        ))}
      <Modal open={editing} title={file} size="xl" onClose={() => setEditing(false)}>
        {editing && <EditTemplate template={template} onClose={() => setEditing(false)} />}
      </Modal>
    </section>
  );
}

export function LibraryPage() {
  const { t } = useTranslation();
  const templates = useQuery({
    queryKey: templatesKey,
    queryFn: () => api.get<{ templates: ConfigTemplate[] }>('/config/templates'),
  });
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const shown = (templates.data?.templates ?? []).filter((tpl) => !needle || tpl.name.toLowerCase().includes(needle));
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
      {(templates.data?.templates.length ?? 0) > 0 && (
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('library.search')}
          aria-label={t('library.search')}
          className="w-full max-w-sm rounded-md border border-border bg-bg0 px-2.5 py-1.5 text-sm outline-none focus:border-accent"
        />
      )}
      {/* One grid per folder, small cards side by side */}
      {(['jail.d', 'filter.d'] as const).map((dir) => {
        const inDir = shown.filter((tpl) => tpl.dir === dir);
        if (inDir.length === 0) return null;
        return (
          <div key={dir} className="space-y-2">
            <h2 className="font-mono text-sm text-muted">
              {dir}/ <span className="font-sans">({inDir.length})</span>
            </h2>
            <div className={CARD_GRID}>
              {inDir.map((tpl) => (
                <TemplateCard key={tpl.id} template={tpl} />
              ))}
            </div>
          </div>
        );
      })}
      <GroupsSection />
      <MachinesSection />
    </div>
  );
}
