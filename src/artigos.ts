// Model Artigo: busca por relevância da base de conhecimento.
import { db, type Artigo } from './db.js';

/** Palavras comuns demais para ajudar na busca. */
const IGNORAR = new Set([
  'que', 'nao', 'com', 'para', 'por', 'uma', 'dos', 'das', 'nos', 'nas', 'meu', 'minha', 'esta',
  'ele', 'ela', 'mas', 'tem', 'sem', 'sao', 'foi', 'ser', 'ter', 'mais', 'muito', 'quando', 'como', 'aqui',
  'isso', 'este', 'essa', 'esse', 'pela', 'pelo', 'tambem', 'ainda', 'aparece', 'consigo', 'favor',
  'funciona', 'funcionando', 'problema', 'problemas', 'dia', 'hoje', 'quero', 'preciso', 'fica', 'ficou',
]);

/** Minúsculas e sem acento, para comparar "não" com "nao". */
export function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Palavras úteis de um texto (3+ letras, sem as muito comuns). */
export function termos(texto: string): string[] {
  const palavras = normalizar(texto).split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !IGNORAR.has(p));
  return [...new Set(palavras)];
}

/** Começo do texto, para listas e sugestões. */
export function resumo(artigo: Pick<Artigo, 'conteudo'>, limite = 140): string {
  const texto = artigo.conteudo.replace(/\s+/g, ' ').trim();
  return texto.length > limite ? texto.slice(0, limite).trimEnd() + '...' : texto;
}

/** % de "sim" em "Isso resolveu?", ou null se ninguém respondeu. */
export function aproveitamento(artigo: Pick<Artigo, 'util_sim' | 'util_nao'>): number | null {
  const total = artigo.util_sim + artigo.util_nao;
  return total ? Math.round((artigo.util_sim * 100) / total) : null;
}

/**
 * Artigos publicados mais parecidos com o texto, do mais relevante ao menos.
 * Cada palavra vale 3 no título/palavras-chave e 1 no texto; o mesmo tipo de problema soma 2.
 * A base é pequena, então a nota é calculada aqui e não no banco.
 */
export async function buscar(texto: string, tipo?: string | null, limite?: number): Promise<(Artigo & { nota: number })[]> {
  const lista = termos(texto);
  if (!lista.length) return [];

  const artigos = await db.selectFrom('artigos').selectAll().where('publicado', '=', 1).execute();

  const resultado = artigos
    .map((artigo) => {
      const titulo = normalizar(`${artigo.titulo} ${artigo.palavras_chave ?? ''}`);
      const conteudo = normalizar(artigo.conteudo);
      let nota = 0;
      for (const termo of lista) nota += (titulo.includes(termo) ? 3 : 0) + (conteudo.includes(termo) ? 1 : 0);
      if (nota > 0 && tipo && artigo.tipo === tipo) nota += 2;
      return { ...artigo, nota };
    })
    .filter((a) => a.nota > 0)
    .sort((a, b) => b.nota - a.nota || b.util_sim - a.util_sim || a.titulo.localeCompare(b.titulo, 'pt-BR'));

  return limite ? resultado.slice(0, limite) : resultado;
}
