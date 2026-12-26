import {useLayoutEffect, useRef} from 'react';
import {Settings2, X} from 'lucide-react';
import type {AgentOptions, PlanningState} from '../../../../packages/domain/planning.mjs';
import type {ProviderId} from '../agents/domain';
import {translate, type Language} from '../i18n';
import PlanningModelControls, {PlanningAgentControl} from './PlanningModelControls';

export type SettingsAnchor = {origin: 'header' | 'composer'; button: HTMLButtonElement};
type Props = {
  id: string;
  anchor: SettingsAnchor;
  language: Language;
  plan: PlanningState | null;
  options: AgentOptions;
  busy: boolean;
  onProvider: (provider: ProviderId) => void;
  onOptions: (options: AgentOptions) => void;
  onClose: () => void;
};

export default function LessonAgentSettings({id, anchor, language, plan, options, busy, onProvider, onOptions, onClose}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const t = (zh: string, en: string) => translate(language, zh, en);
  function dismiss() {
    onClose();
    anchor.button.focus({preventScroll: true});
  }

  useLayoutEffect(() => {
    const panel = ref.current!;
    const aside = panel.parentElement!;
    const {button, origin} = anchor;
    const above = origin === 'composer';
    // The composer's bevel clips descendants. Place the panel on the assistant
    // itself, measuring the actual trigger even after a pane or font resize.
    const position = () => {
      if (!button.isConnected || !button.getClientRects().length) {onClose(); return;}
      const box = aside.getBoundingClientRect();
      const target = button.getBoundingClientRect();
      const offset = above ? box.bottom - aside.clientTop - target.top : target.bottom - box.top - aside.clientTop;
      const inset = Math.round(offset) + 7;
      panel.style.setProperty(above ? 'bottom' : 'top', inset + 'px');
      panel.style.maxHeight = Math.max(0, aside.clientHeight - inset - 8) + 'px';
    };
    // GameSelect renders its listbox in a portal outside the assistant.
    const outside = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node) || panel.contains(target) || button.contains(target)) return;
      const menu = panel.querySelector('[aria-expanded="true"]')?.getAttribute('aria-controls');
      if (menu && document.getElementById(menu)?.contains(target)) return;
      onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      onClose();
      button.focus({preventScroll: true});
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(aside);
    observer.observe(button);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    panel.querySelector<HTMLElement>('[role="combobox"]:enabled')?.focus({preventScroll: true});
    if (!panel.contains(document.activeElement)) panel.focus({preventScroll: true});
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [anchor, onClose]);

  return <div ref={ref} id={id} role="dialog" aria-labelledby={id + '-title'} tabIndex={-1}
    className="notebook-agent-settings" data-origin={anchor.origin}>
    <header>
      <strong id={id + '-title'}><Settings2 aria-hidden="true"/>{t('智能体设置', 'Agent settings')}</strong>
      <button type="button" aria-label={t('关闭智能体设置', 'Close agent settings')} onClick={dismiss}><X aria-hidden="true"/></button>
    </header>
    {plan ? <>
      <PlanningAgentControl state={plan} language={language} busy={busy} onProvider={onProvider} above={anchor.origin === 'composer'}/>
      <PlanningModelControls state={{...plan, agentOptions: options}} language={language} busy={busy} onOptions={onOptions}/>
    </> : <p>{t('请先在项目中连接智能体。', 'Connect an agent in this project first.')}</p>}
  </div>;
}
