import {useId, useLayoutEffect, useRef, type CSSProperties, type Dispatch, type SetStateAction} from 'react';
import {Bot, Film, Globe2, MousePointerClick, Settings, SlidersHorizontal, TentTree, UserRound, Volume2} from 'lucide-react';
import {translate, type Language} from '../i18n';
import BackHomeButton from './BackHomeButton';
import GameButton from './GameButton';
import GameToggle from './GameToggle';
import GameSelect from './GameSelect';
import './settings.css';

const ASSET = import.meta.env.BASE_URL + 'assets/images/';
type Copy = {zh: string; en: string};
const icons = {general: Settings, sound: Volume2, account: UserRound, language: Globe2, motion: Film, volume: SlidersHorizontal, effects: MousePointerClick, agent: Bot};
type Icon = keyof typeof icons;
const copy = (zh: string, en: string): Copy => ({zh, en});
export type SoundPreferences = {enabled: boolean; volume: number; effects: boolean; motion: boolean};
type ItemBase = {id: string; label: Copy; icon: Icon; disabled?: boolean; hint?: Copy};
export type SettingsItem = ItemBase & (
  {kind: 'select'; value: string; options: {value: string; label: string}[]; onChange: (value: string) => void} |
  {kind: 'switch'; value: boolean; onChange: (value: boolean) => void} |
  {kind: 'range'; value: number; onChange: (value: number) => void} |
  {kind: 'action'; buttonLabel?: Copy; onAction: () => void} |
  {kind: 'text'; value: string}
);
export type SettingsCategory = {id: string; label: Copy; icon: Icon; groups: {id: string; label?: Copy; items: SettingsItem[]}[]};

export function SettingsSurface({language, categories, activeId, onSelect, onBack}: {
  language: Language; categories: SettingsCategory[]; activeId: string; onSelect: (id: string) => void; onBack: () => void;
}) {
  const t = (value: Copy) => translate(language, value.zh, value.en);
  const category = categories.find(item => item.id === activeId) ?? categories[0];
  const content = useRef<HTMLDivElement>(null);
  const positions = useRef<Record<string, number>>({});
  const scope = useId();
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = positions.current[category?.id] ?? 0;
  }, [category?.id]);
  if (!category) return null;
  return <section className="camp-settings-page" data-layout-region="settings" aria-labelledby={`${scope}-title`}>
    <div className="camp-stage" style={{'--camp-thumb-image': `url("${ASSET}settings-control-thumb-v1.png")`} as CSSProperties}>
      <img className="camp-scene" src={ASSET + 'settings-camp-blank-v1.png'} alt="" draggable="false" />
      <BackHomeButton language={language} className="camp-back" onClick={onBack}/>
      <h1 className="camp-title" id={`${scope}-title`}>{t(copy('设置', 'Settings'))}</h1>
      <nav className="camp-nav camp-scroll" aria-label={t(copy('设置分类', 'Settings categories'))} data-layout-region="settings-navigation">
        {categories.map(item => {
          const Icon = icons[item.icon];
          return <GameButton key={item.id} variant={category.id === item.id ? 'primary' : 'secondary'} className={`camp-category ${category.id === item.id ? 'is-selected' : ''}`} leadingIcon={<Icon focusable="false"/>} aria-current={category.id === item.id ? 'page' : undefined} aria-controls={`${scope}-content`} onClick={() => onSelect(item.id)}>{t(item.label)}</GameButton>;
        })}
      </nav>
      <section className="camp-workspace" aria-labelledby={`${scope}-section-title`}>
        <h2 id={`${scope}-section-title`}><span>{t(category.label)}</span></h2>
        <div ref={content} id={`${scope}-content`} className="camp-content camp-scroll" data-layout-region="settings-content" onScroll={event => {positions.current[category.id] = event.currentTarget.scrollTop;}}>
          {category.groups.map(group => <section className="camp-group" key={group.id} aria-labelledby={group.label ? `${scope}-${category.id}-${group.id}` : undefined}>
            {group.label && <h3 id={`${scope}-${category.id}-${group.id}`}>{t(group.label)}</h3>}
            {group.items.map(item => <SettingRow key={item.id} item={item} language={language} id={`${scope}-${category.id}-${group.id}-${item.id}`} />)}
          </section>)}
          <div className="camp-imprint" aria-hidden="true"><TentTree /></div>
        </div>
      </section>
    </div>
  </section>;
}

function SettingRow({item, language, id}: {item: SettingsItem; language: Language; id: string}) {
  const label = translate(language, item.label.zh, item.label.en);
  const Icon = icons[item.icon];
  if (item.kind === 'action' && !item.buttonLabel) return <GameButton variant="secondary" className="camp-action" leadingIcon={<Icon focusable="false"/>} onClick={item.onAction} disabled={item.disabled} data-setting-id={item.id}>{label}</GameButton>;
  const field = item.kind === 'select' || item.kind === 'range' || item.kind === 'switch';
  return <div className={`camp-row camp-row-${item.kind}`} data-setting-id={item.id}>
    <div className="camp-row-label">
      <span className="camp-mark" aria-hidden="true"><Icon /></span>
      <div>
        {field ? <label id={`${id}-label`} htmlFor={id}>{label}</label> : <span>{label}</span>}
        {item.hint && <small>{translate(language, item.hint.zh, item.hint.en)}</small>}
      </div>
    </div>
    <div className="camp-row-control">
      {item.kind === 'select' && <GameSelect className="camp-select" id={id} aria-labelledby={`${id}-label`}
        value={item.value} options={item.options} disabled={item.disabled} onChange={item.onChange}/>}
      {item.kind === 'switch' && <GameToggle id={id} label={label} labelId={`${id}-label`} checked={item.value} disabled={item.disabled} onChange={item.onChange}/>}
      {item.kind === 'range' && <div className="camp-volume" style={{'--camp-level': `${item.value}%`} as CSSProperties}><input id={id} type="range" min="0" max="100" value={item.value} aria-valuetext={`${item.value}%`} disabled={item.disabled} onChange={event => item.onChange(Number(event.target.value))} /><output htmlFor={id}>{item.value}%</output></div>}
      {item.kind === 'text' && <span className="camp-account-name">{item.value}</span>}
      {item.kind === 'action' && item.buttonLabel && <GameButton variant="secondary" className="camp-action" onClick={item.onAction} disabled={item.disabled}>{translate(language, item.buttonLabel.zh, item.buttonLabel.en)}</GameButton>}
    </div>
  </div>;
}

export default function SettingsPage({language, onLanguage, sound, onSound, reducedMotion, activeId, onSelect, accountName, busy, onAccount, onBack, onAgents}: {
  language: Language; onLanguage: (language: Language) => void; sound: SoundPreferences; onSound: Dispatch<SetStateAction<SoundPreferences>>; reducedMotion: boolean;
  activeId: string; onSelect: (id: string) => void; accountName?: string; busy: boolean; onAccount: () => void; onBack: () => void; onAgents?: () => void;
}) {
  const categories: SettingsCategory[] = [
    {id: 'general', label: copy('通用', 'General'), icon: 'general', groups: [{id: 'preferences', items: [
      {id: 'language', label: copy('语言', 'Language'), icon: 'language', kind: 'select', value: language, options: [{value: 'zh-CN', label: '简体中文'}, {value: 'en', label: 'English'}], onChange: value => onLanguage(value as Language)},
      {id: 'motion', label: copy('主页动画', 'Home animation'), icon: 'motion', kind: 'switch', value: sound.motion && !reducedMotion, disabled: reducedMotion,
        hint: reducedMotion ? copy('系统已开启减弱动态效果', 'Reduce Motion is on in system settings') : undefined,
        onChange: value => onSound(previous => ({...previous, motion: value}))},
    ]}]},
    {id: 'sound', label: copy('声音', 'Sound'), icon: 'sound', groups: [{id: 'audio', items: [
      {id: 'enabled', label: copy('声音', 'Sound'), icon: 'sound', kind: 'switch', value: sound.enabled, onChange: value => onSound(previous => ({...previous, enabled: value}))},
      {id: 'volume', label: copy('音量', 'Volume'), icon: 'volume', kind: 'range', value: sound.volume, onChange: value => onSound(previous => ({...previous, volume: value}))},
      {id: 'effects', label: copy('交互音效', 'Interface sounds'), icon: 'effects', kind: 'switch', value: sound.effects, onChange: value => onSound(previous => ({...previous, effects: value}))},
    ]}]},
    {id: 'agents', label: copy('智能体', 'Agents'), icon: 'agent', groups: [{id: 'connections', items: [
      {id: 'manage', label: copy('默认智能体', 'Default agent'), buttonLabel: copy('检测与选择', 'Detect and choose'), icon: 'agent', kind: 'action', onAction: () => onAgents?.(), disabled: !onAgents},
    ]}]},
    {id: 'account', label: copy('账户', 'Account'), icon: 'account', groups: [{id: 'identity', items: [
      {id: 'identity', label: copy('当前账户', 'Current account'), icon: 'account', kind: 'text', value: accountName || translate(language, '未登录', 'Not signed in')},
      {id: 'open', label: copy('我的账户', 'My account'), icon: 'account', kind: 'action', onAction: onAccount, disabled: busy},
    ]}]},
  ];
  return <SettingsSurface language={language} categories={categories} activeId={activeId} onSelect={onSelect} onBack={onBack} />;
}
