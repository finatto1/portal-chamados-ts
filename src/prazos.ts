// Prazo de atendimento por urgência e tempo de resolução
// (no Laravel: métodos do model Chamado e PainelController::indicadores).
import { sql } from 'kysely';
import type { Chamado, Urgencia } from './db.js';

/** Prazo de atendimento por urgência, em horas corridas. */
export const PRAZO_HORAS: Record<Urgencia, number> = { alta: 4, media: 24, baixa: 72 };

const ROTULO_URGENCIA: Record<Urgencia, string> = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const MINUTO = 60 * 1000;

type ComDatas = Pick<Chamado, 'created_at' | 'urgencia' | 'status' | 'resolvido_em'>;

/** Até quando o chamado deveria ser resolvido. */
export function prazo(c: ComDatas): Date {
  return new Date((c.created_at?.getTime() ?? Date.now()) + PRAZO_HORAS[c.urgencia] * 60 * MINUTO);
}

/** Ainda não resolvido e com o prazo vencido. */
export function atrasado(c: ComDatas): boolean {
  return c.status !== 'resolvido' && Date.now() > prazo(c).getTime();
}

/** Resolvido dentro do prazo? (null enquanto não for resolvido) */
export function resolvidoNoPrazo(c: ComDatas): boolean | null {
  return c.resolvido_em ? c.resolvido_em.getTime() <= prazo(c).getTime() : null;
}

/** Minutos entre a abertura e a resolução. */
export function minutosAteResolver(c: ComDatas): number | null {
  return c.resolvido_em && c.created_at ? Math.floor((c.resolvido_em.getTime() - c.created_at.getTime()) / MINUTO) : null;
}

/** 75 -> "1h 15min"; 3000 -> "2d 2h". */
export function duracao(minutos: number | null): string {
  if (minutos === null) return '—';
  const total = Math.round(minutos);
  const dias = Math.floor(total / 1440);
  const horas = Math.floor((total % 1440) / 60);
  const min = total % 60;
  if (dias > 0) return `${dias}d${horas ? ` ${horas}h` : ''}`;
  if (horas > 0) return `${horas}h${min ? ` ${min}min` : ''}`;
  return `${min}min`;
}

/** Texto curto da situação do prazo: "Atrasado há 3h", "Vence em 40min", "No prazo"... */
export function situacaoPrazo(c: ComDatas): { classe: string; texto: string } {
  if (c.status === 'resolvido') {
    return resolvidoNoPrazo(c)
      ? { classe: 'prazo-ok', texto: 'Resolvido no prazo' }
      : { classe: 'prazo-fora', texto: 'Resolvido fora do prazo' };
  }

  const minutos = Math.floor((prazo(c).getTime() - Date.now()) / MINUTO);
  return minutos < 0
    ? { classe: 'prazo-atrasado', texto: `Atrasado há ${duracao(-minutos)}` }
    : { classe: minutos <= 60 ? 'prazo-alerta' : 'prazo-ok', texto: `Vence em ${duracao(minutos)}` };
}

/** Condição SQL: não resolvidos com o prazo vencido (alias "c" da tabela chamados). */
export const sqlAtrasados = sql<boolean>`c.status != 'resolvido' AND TIMESTAMPADD(HOUR, CASE c.urgencia WHEN 'alta' THEN ${PRAZO_HORAS.alta} WHEN 'media' THEN ${PRAZO_HORAS.media} ELSE ${PRAZO_HORAS.baixa} END, c.created_at) < NOW()`;

/** Prazo e tempo de atendimento dos chamados filtrados. */
export function indicadores(chamados: ComDatas[]) {
  const resolvidos = chamados.filter((c) => c.resolvido_em !== null);
  const media = (lista: ComDatas[]) =>
    lista.length ? lista.reduce((s, c) => s + (minutosAteResolver(c) ?? 0), 0) / lista.length : null;
  const noPrazo = resolvidos.filter((c) => resolvidoNoPrazo(c)).length;

  const porUrgencia = (['alta', 'media', 'baixa'] as const).map((urgencia) => {
    const grupo = resolvidos.filter((c) => c.urgencia === urgencia);
    const m = media(grupo);
    return { rotulo: ROTULO_URGENCIA[urgencia], media: m, texto: duracao(m), prazo: PRAZO_HORAS[urgencia] * 60, qtd: grupo.length };
  });

  return {
    atrasados: chamados.filter(atrasado).length,
    tempoMedio: duracao(media(resolvidos)),
    qtdResolvidos: resolvidos.length,
    percentualPrazo: resolvidos.length ? Math.round((noPrazo / resolvidos.length) * 100) : null,
    porUrgencia,
  };
}
