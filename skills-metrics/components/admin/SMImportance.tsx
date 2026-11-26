'use client';
// =============================================================================
// SMImportance.tsx · Role Skill Importance: Heads of Department decide which skills matter for each role
// Screen / URL: /importance
// Who sees it: "View role skill importance" holders (Managers / Supervisors and Administrators by default); saving
//   needs "Set role skill importance". Only departments in the person's scope are listed, so an HOD sees their own.
// Used by: SkillMatrixApp.tsx (page "importance")   Depends on: smUI, smApi, lib/scoring.js (IMPORTANCE),
//   lib/importance.js (SOURCE_LABEL); GET / PUT /api/importance
// Sections (search for these markers): IMPORTANCE · Screen, IMPORTANCE · Table, IMPORTANCE · Saving
// Rules shown on screen (Nov 2026 update): a skill counts for a person only when it is relevant to their role
// (importance 2 or higher). Importance 1 = Not Important = left out of their ratings and gaps. Settings are layered:
// person > role (department + grade) > whole department > default (own department's and general skills).
// =============================================================================
import React, { useEffect, useState } from 'react';
import { Page, PageHeader, Card, Btn, Sel, Badge, EmptyState, DataTable, Toggle } from '@/components/shared/smUI';
import { useLoad, qs, api } from '@/components/shared/smApi';
import { IMPORTANCE } from '@/lib/scoring';
import { SOURCE_LABEL } from '@/lib/importance';

const LEVELS = [1, 2, 3, 4, 5];
const impLabel = n => (IMPORTANCE[n] ? n + ' · ' + IMPORTANCE[n].label : '—');

// ===== IMPORTANCE · Screen =====
export default function SMImportance({ toast }) {
  const [f, setF] = useState({ departmentId: '', level: 'department', gradeId: '', staffId: '', all: false });
  const query = qs({ departmentId: f.departmentId, gradeId: f.level === 'role' ? f.gradeId : '', staffId: f.level === 'person' ? f.staffId : '', all: f.all ? '1' : '' });
  const waiting = (f.level === 'role' && !f.gradeId) || (f.level === 'person' && !f.staffId);
  const { data: d, error, reload } = useLoad(waiting ? null : '/api/importance' + query);
  // While a grade or person is still to be chosen, the department-level read supplies the grade and staff lists.
  const lk = useLoad(waiting ? '/api/importance' + qs({ departmentId: f.departmentId }) : null).data;
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft({}); }, [query]);
  const meta = d || lk;
  const set = (k, v) => setF(x => ({ ...x, [k]: v, ...(k === 'departmentId' ? { staffId: '' } : {}), ...(k === 'level' ? { gradeId: '', staffId: '' } : {}) }));

  const target = f.level === 'person' ? (meta?.staff || []).find(s => String(s.id) === f.staffId)?.name
    : f.level === 'role' ? 'Role: ' + ((meta?.grades || []).find(g => String(g.id) === f.gradeId)?.name || '') : 'Whole department';
  const filters = meta ? <>
    {meta.departments.length > 1 ? <Sel value={f.departmentId || String(meta.departmentId || '')} onChange={v => set('departmentId', v)} options={meta.departments.map(x => [String(x.id), x.name])} style={{ flex: '1 1 180px', maxWidth: '260px' }} /> : null}
    <Sel value={f.level} onChange={v => set('level', v)} options={[['department', 'Whole department'], ['role', 'A role (grade / job level)'], ['person', 'One person']]} style={{ flex: '1 1 160px', maxWidth: '220px' }} />
    {f.level === 'role' ? <Sel value={f.gradeId} onChange={v => set('gradeId', v)} options={[['', 'Choose a grade…'], ...meta.grades.map(g => [String(g.id), g.name])]} style={{ flex: '1 1 180px', maxWidth: '260px' }} /> : null}
    {f.level === 'person' ? <Sel value={f.staffId} onChange={v => set('staffId', v)} options={[['', 'Choose a person…'], ...meta.staff.map(s => [String(s.id), s.name + ' (' + s.staffNo + ')'])]} style={{ flex: '1 1 200px', maxWidth: '300px' }} /> : null}
  </> : null;
  const header = <PageHeader title="Role Skill Importance" filters={filters}
    description="Decide which skills matter for each role in your department. Only relevant skills (importance 2 or higher) count towards a person's ratings and gaps; skills marked 1 · Not Important are left out, so nobody is penalised for a skill their job does not need." />;

  if (error) return <Page>{header}<Card><EmptyState icon="icon-circle-alert" title="Role skill importance could not be loaded" text={error} /></Card></Page>;
  if (!meta) return <Page>{header}<Card><EmptyState icon="icon-loader" title="Loading…" /></Card></Page>;
  if (!meta.departments.length) return <Page>{header}<Card><EmptyState icon="icon-building-2" title="No departments in your scope" text="Ask an administrator to give you a department." /></Card></Page>;
  if (!d) return <Page>{header}<Card><EmptyState icon="icon-mouse-pointer-click" title={f.level === 'role' ? 'Choose a grade' : 'Choose a person'} text="Pick who these settings are for." /></Card></Page>;

  const canEdit = d.canEdit, changed = Object.keys(draft).length;
  const rows = d.competencies.map(c => ({ ...c, ...(draft[c.id] || {}), dirty: !!draft[c.id] }));
  const edit = (c, patch) => setDraft(x => {
    const base = x[c.id] || { importance: c.setHere ? c.importance : null, expectedLevel: c.expectedLevel };
    const next = { ...base, ...patch };
    // Setting an importance at this level for the first time fills the expected level from what was inherited.
    if (patch.importance != null && base.importance == null && next.expectedLevel == null) next.expectedLevel = c.expectedLevel;
    return { ...x, [c.id]: next };
  });

  // ===== IMPORTANCE · Saving =====
  const save = async () => {
    setBusy(true);
    try {
      const items = Object.entries(draft).map(([cid, v]) => ({ competencyId: Number(cid), importance: v.importance ?? null, expectedLevel: v.expectedLevel ?? null }));
      const r = await api('PUT', '/api/importance', { departmentId: d.departmentId, gradeId: f.level === 'role' ? Number(f.gradeId) : null, staffId: f.level === 'person' ? Number(f.staffId) : null, items });
      toast && toast(r.changed ? 'Saved ' + r.changed + ' change' + (r.changed === 1 ? '' : 's') + ' · dashboards and reports now use these settings' : 'Nothing changed');
      setDraft({}); reload();
    } catch (e) { toast && toast(e.message); }
    setBusy(false);
  };

  const relevantCount = rows.filter(r => (r.dirty ? r.importance != null ? r.importance >= d.relevantFrom : r.relevant : r.relevant)).length;
  return (
    <Page>
      {header}
      <Card title={target + ' · ' + (meta.departments.find(x => x.id === d.departmentId)?.name || '')}
        sub={relevantCount + ' of ' + rows.length + ' skills relevant · More specific settings win: person, then role (grade), then whole department, then the default'}
        actions={<div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <Toggle on={f.all} onClick={() => set('all', !f.all)} label="Show other departments' skills" />
          {canEdit ? <><Btn disabled={!changed || busy} onClick={() => setDraft({})}>Discard</Btn><Btn kind="primary" icon="icon-save" disabled={!changed} busy={busy} onClick={save}>{changed ? 'Save ' + changed + ' change' + (changed === 1 ? '' : 's') : 'Save'}</Btn></> : null}
        </div>} flush>
        {/* ===== IMPORTANCE · Table ===== */}
        <DataTable minWidth={880} rowKey={r => r.id} rows={rows} empty={<EmptyState icon="icon-network" title="No skills to show" text="Add competencies in the Competency Framework, or show other departments' skills." />}
          columns={[
            { key: 'name', label: 'Skill', render: r => <div><div style={{ fontWeight: 600 }}>{r.name}</div><div style={{ fontSize: '11.5px', color: '#6b7280' }}>{[r.category, r.general ? 'General skill' : r.ownDepartment ? 'Department skill' : 'Other department'].filter(Boolean).join(' · ')}</div></div> },
            { key: 'importance', label: 'Importance for this ' + (f.level === 'person' ? 'person' : f.level === 'role' ? 'role' : 'department'), render: r => {
              const here = r.dirty ? r.importance : r.setHere ? r.importance : null;
              const inherited = r.setHere && !r.dirty ? null : (r.importance != null && !r.dirty ? impLabel(r.importance) : r.relevant ? 'relevant by default' : 'not relevant by default');
              return canEdit ? <Sel value={here == null ? '' : String(here)} onChange={v => edit(r, { importance: v === '' ? null : Number(v) })}
                options={[['', 'Not set here' + (inherited ? ' (' + inherited + ')' : '')], ...LEVELS.map(n => [String(n), impLabel(n)])]} style={{ minWidth: '230px' }} />
                : <span>{r.importance != null ? impLabel(r.importance) : r.relevant ? 'Relevant (default)' : 'Not relevant (default)'}</span>;
            } },
            { key: 'expected', label: 'Expected level', align: 'center', render: r => {
              const editable = canEdit && (r.dirty ? r.importance != null : r.setHere);
              return editable ? <Sel value={String(r.expectedLevel ?? '')} onChange={v => edit(r, { expectedLevel: Number(v) })} options={LEVELS.map(n => [String(n), String(n)])} style={{ width: '70px' }} />
                : <span style={{ font: "600 13px 'JetBrains Mono',monospace" }}>{r.expectedLevel ?? '—'}</span>;
            } },
            { key: 'counts', label: 'Counts in ratings?', render: r => {
              const rel = r.dirty ? (r.importance != null ? r.importance >= d.relevantFrom : r.relevant) : r.relevant;
              return <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
                <Badge bg={rel ? '#e3f4e6' : '#f3f4f6'} fg={rel ? '#1f7a35' : '#6b7280'}>{rel ? 'Relevant' : 'Not relevant · excluded'}</Badge>
                <span style={{ fontSize: '11px', color: '#6b7280' }}>{r.dirty ? 'Unsaved change' : SOURCE_LABEL[r.source]}</span></div>;
            } },
          ]} />
      </Card>
    </Page>
  );
}
