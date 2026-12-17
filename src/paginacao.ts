// Equivalente ao ->paginate(20)->withQueryString() do Laravel.
import type { Request } from 'express';

export const POR_PAGINA = 20;

export interface Paginador {
  atual: number;
  ultima: number;
  total: number;
  primeiro: number; // número do 1º item mostrado (0 se vazio)
  ultimo: number; // número do último item mostrado
  offset: number;
  porPagina: number;
  /** Páginas a mostrar: primeira, última e até 2 vizinhas da atual. */
  paginas: number[];
  /** URL da página n mantendo os outros filtros da tela. */
  url: (n: number) => string;
}

/** Página pedida em ?page= (inválida ou fora do intervalo vira a mais próxima). */
export function paginar(req: Request, total: number, porPagina = POR_PAGINA): Paginador {
  const ultima = Math.max(1, Math.ceil(total / porPagina));
  const pedida = Number(req.query.page);
  const atual = Number.isInteger(pedida) && pedida >= 1 ? Math.min(pedida, ultima) : 1;
  const offset = (atual - 1) * porPagina;

  const paginas = [...new Set([1, ultima, ...intervalo(Math.max(1, atual - 2), Math.min(ultima, atual + 2))])].sort(
    (a, b) => a - b,
  );

  return {
    atual,
    ultima,
    total,
    primeiro: total === 0 ? 0 : offset + 1,
    ultimo: Math.min(offset + porPagina, total),
    offset,
    porPagina,
    paginas,
    url: (n) => urlComQuery(req, { page: n === 1 ? null : String(n) }),
  };
}

/** URL atual trocando alguns parâmetros (null remove), como o fullUrlWithQuery do Laravel. */
export function urlComQuery(req: Request, trocas: Record<string, string | null>): string {
  const params = new URLSearchParams();
  for (const [chave, valor] of Object.entries(req.query)) {
    if (typeof valor === 'string') params.set(chave, valor);
  }
  for (const [chave, valor] of Object.entries(trocas)) {
    if (valor === null) params.delete(chave);
    else params.set(chave, valor);
  }
  const qs = params.toString();
  return req.path + (qs ? `?${qs}` : '');
}

function intervalo(de: number, ate: number): number[] {
  return Array.from({ length: Math.max(0, ate - de + 1) }, (_, i) => de + i);
}
