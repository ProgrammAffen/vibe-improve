// A template has at most one slot. Wrap a selection or highlight the sample
// argument so that the next keystroke replaces it without touching the braces.
type FormulaTemplate = {
  name: [string, string];
  symbol: string;
  prefix: string;
  slot?: string;
  suffix?: string;
};

export const formulaTemplates: FormulaTemplate[] = [
  {name: ['分数', 'Fraction'], symbol: '\\frac{a}{b}', prefix: '\\frac{', slot: 'a', suffix: '}{b}'},
  {name: ['平方根', 'Square root'], symbol: '\\sqrt{x}', prefix: '\\sqrt{', slot: 'x', suffix: '}'},
  {name: ['上标', 'Superscript'], symbol: 'x^2', prefix: '^{', slot: '2', suffix: '}'},
  {name: ['下标', 'Subscript'], symbol: 'x_i', prefix: '_{', slot: 'i', suffix: '}'},
  {name: ['乘点', 'Multiplication dot'], symbol: 'a\\cdot b', prefix: '\\cdot '},
  {name: ['乘号', 'Times'], symbol: '\\times', prefix: '\\times '},
  {name: ['圆周率', 'Pi'], symbol: '\\pi', prefix: '\\pi '},
  {name: ['求和', 'Sum'], symbol: '\\sum', prefix: '\\sum_{i=1}^{n} ', slot: 'x_i'},
  {name: ['积分', 'Integral'], symbol: '\\int', prefix: '\\int_{a}^{b} ', slot: 'f(x)', suffix: '\\,dx'},
];

export function formulaInsertion({prefix, slot, suffix = ''}: FormulaTemplate, selected: string, before: string) {
  // A script needs a base. Keep an existing one, e.g. c| → c^{2}.
  if ((prefix === '^{' || prefix === '_{') && !/[\p{L}\p{N})\]}|]\s*$/u.test(before)) prefix = 'x' + prefix;
  const text = prefix + (slot ? selected || slot : '') + suffix;
  const highlight = slot && !selected;
  return {text, start: highlight ? prefix.length : text.length, end: highlight ? prefix.length + slot.length : text.length};
}
