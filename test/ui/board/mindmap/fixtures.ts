// Mind map boards for the model tests and the visual harness (WP-W4-B): a small launch plan, the three layouts side by
// side, a full 500-topic map, and a hostile one (depth 32, a 10,000-character topic, bidi and invisible characters).

import type { BoardItem, BoardPage, Topic } from '../../../../src/shared/board/schema.ts';

export const t = (id: string, text: string, children: Topic[] = [], extra: Partial<Topic> = {}): Topic => ({ id, text, ...(children.length > 0 ? { children } : {}), ...extra });

export const launchRoot = (): Topic =>
  t('t_root', 'Launch plan', [
    t('t_price', 'Pricing', [t('t_free', 'Free tier'), t('t_team', 'Team plan'), t('t_ent', 'Enterprise')]),
    t('t_mkt', 'Marketing', [t('t_blog', 'Blog post'), t('t_video', 'Launch video', [t('t_script', 'Script'), t('t_shoot', 'Shoot'), t('t_edit', 'Edit')], { collapsed: true })]),
    t('t_eng', 'Engineering', [t('t_bill', 'Billing'), t('t_onb', 'Onboarding flow')]),
    t('t_sup', 'Support'),
  ]);

export const launchMap = (extra: Partial<BoardItem> = {}): BoardItem => ({ id: 'map_launch', type: 'mindmap', x: 120, y: 260, root: launchRoot(), ...extra }) as BoardItem;

export const demoPage = (): BoardPage => ({
  id: 'p_maps',
  title: 'Maps',
  items: [launchMap(), { id: 'st_note', type: 'sticky', x: -180, y: 60, w: 200, h: 140, text: 'Ideas for the launch', color: 'yellow' } as BoardItem],
});

const small = (prefix: string): Topic =>
  t(`${prefix}_root`, 'Hiring', [
    t(`${prefix}_a`, 'Design', [t(`${prefix}_a1`, 'Brand'), t(`${prefix}_a2`, 'Product')]),
    t(`${prefix}_b`, 'Engineering', [t(`${prefix}_b1`, 'Frontend'), t(`${prefix}_b2`, 'Backend')]),
    t(`${prefix}_c`, 'Sales'),
    t(`${prefix}_d`, 'Support', [t(`${prefix}_d1`, 'Docs')]),
  ]);

/** The three layouts, line styles and topic shapes side by side. */
export const layoutsPage = (): BoardPage => ({
  id: 'p_layouts',
  title: 'Layouts',
  items: [
    { id: 'map_right', type: 'mindmap', x: 40, y: 140, root: small('r'), topicShape: 'pill' } as BoardItem,
    { id: 'map_both', type: 'mindmap', x: 900, y: 140, layout: 'both', branchStyle: 'elbow', root: small('b') } as BoardItem,
    { id: 'map_down', type: 'mindmap', x: 520, y: 560, layout: 'down', topicShape: 'underline', root: small('d') } as BoardItem,
  ],
});

/** A full map: 500 topics, five levels. */
export const bigRoot = (count = 500): Topic => {
  let n = 1;
  const make = (depth: number, width: number): Topic[] => {
    const out: Topic[] = [];
    for (let i = 0; i < width && n < count; i += 1) {
      n += 1;
      const id = `t_${n}`;
      const kids = depth < 4 ? make(depth + 1, depth === 1 ? 7 : 4) : [];
      out.push(t(id, `Topic ${n} ${depth % 2 === 0 ? 'with a longer label that wraps' : ''}`.trim(), kids));
    }
    return out;
  };
  return t('t_1', 'Everything we know', make(1, 10));
};

export const bigPage = (): BoardPage => ({ id: 'p_big', title: 'Big', items: [{ id: 'map_big', type: 'mindmap', x: 0, y: 0, root: bigRoot() } as BoardItem] });

/** Depth 32, a 10,000-character topic, right-to-left and invisible characters. */
export const hostileRoot = (): Topic => {
  let chain: Topic = t('t_deep_32', 'Level 32');
  for (let d = 31; d >= 2; d -= 1) chain = t(`t_deep_${d}`, `Level ${d}`, [chain]);
  return t('t_h_root', 'Hostile \u202ehello\u202c \u200b\u200bmap', [
    chain,
    t('t_huge', 'word '.repeat(2_000)),
    t('t_rtl', 'مرحبا שלום'),
    t('t_html', '<img src=x onerror=alert(1)> <b>bold</b>'),
  ]);
};

export const hostilePage = (): BoardPage => ({ id: 'p_hostile', title: 'Hostile', items: [{ id: 'map_hostile', type: 'mindmap', x: 0, y: 0, root: hostileRoot() } as BoardItem] });
