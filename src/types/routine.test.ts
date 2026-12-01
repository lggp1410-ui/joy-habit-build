import { describe, expect, it } from 'vitest';
import { ICON_CATEGORIES } from './routine';

describe('icon library categories', () => {
  it('keeps the exact 22 categories in the order requested by the user', () => {
    expect([...ICON_CATEGORIES]).toEqual([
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
    ]);
  });
});
