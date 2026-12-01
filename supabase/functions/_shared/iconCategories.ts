export const ICON_CATEGORY_ORDER = [
  'Manha',
  'Tarde/Noite',
  'Saude',
  'Aprender',
  'Emoji',
  'Trabalho',
  'Profissoes',
  'Veiculos',
  'Familia',
  'Bebe/Crianca',
  'Beleza',
  'Eletronicos',
  'Culinaria',
  'Trabalhos-da-Casa',
  'Frutas',
  'Bebidas',
  'Exercicios',
  'Pets',
  'Lazer',
  'Comercio',
  'Musica',
  'Religiao',
] as const;

export function sanitizePath(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9\-_./]/g, '')
    .replace(/-+/g, '-');
}

function categoryKey(value: string): string {
  return sanitizePath(value).toLowerCase();
}

const CATEGORY_ALIASES: Record<string, string> = {
  'tarefas-da-casa': 'Trabalhos-da-Casa',
  'resto-do-dia': 'Tarde/Noite',
  'infantil': 'Bebe/Crianca',
  '16_frutas': 'Frutas',
  '14_exercicios': 'Exercicios',
  'exercicio': 'Exercicios',
};

export function canonicalCategory(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const key = categoryKey(value);
  const alias = CATEGORY_ALIASES[key];
  if (alias) return alias;
  return ICON_CATEGORY_ORDER.find((category) => categoryKey(category) === key) ?? null;
}
