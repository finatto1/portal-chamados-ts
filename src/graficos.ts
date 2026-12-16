// Dados dos gráficos do painel da TI, calculados sobre os chamados já filtrados.
import { TIPOS, type Chamado } from './db.js';

const ROTULO_TIPO: Record<(typeof TIPOS)[number], string> = {
  computador: 'Computador',
  impressora: 'Impressora',
  internet: 'Internet',
  sistema: 'Sistema',
  email: 'E-mail',
  outros: 'Outros',
};

const DIA_MS = 24 * 60 * 60 * 1000;
const diaEmBrasilia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }); // AAAA-MM-DD

/** AAAA-MM-DD do dia em Brasília. */
function chaveDoDia(data: Date): string {
  return diaEmBrasilia.format(data);
}

/** Meia-noite UTC de um AAAA-MM-DD, só para contar dias sem fuso no meio. */
function paraDia(chave: string): Date {
  return new Date(`${chave}T00:00:00Z`);
}

function formatar(dia: Date, comAno = false): string {
  const [ano, mes, d] = dia.toISOString().slice(0, 10).split('-');
  return comAno ? `${d}/${mes}/${ano}` : `${d}/${mes}`;
}

export interface Barra {
  rotulo: string;
  total: number;
}

export interface Graficos {
  porDia: { data: string; curta: string; total: number }[];
  porDiaPeriodo: string;
  porDiaCortado: boolean;
  porTipo: Barra[];
  porResponsavel: Barra[];
}

type ChamadoComTecnico = Chamado & { tecnico_nome: string | null };

export function montarGraficos(chamados: ChamadoComTecnico[], de?: string, ate?: string): Graficos {
  // Chamados abertos por dia: o período do filtro, ou os últimos 30 dias.
  // Limitado a 60 dias para as colunas não ficarem finas demais.
  const fim = paraDia(ate ?? chaveDoDia(new Date()));
  let inicio = de ? paraDia(de) : new Date(fim.getTime() - 29 * DIA_MS);
  const cortado = (fim.getTime() - inicio.getTime()) / DIA_MS > 59;
  if (cortado) inicio = new Date(fim.getTime() - 59 * DIA_MS);

  const contagemDia = new Map<string, number>();
  for (const c of chamados) {
    if (!c.created_at) continue;
    const chave = chaveDoDia(c.created_at);
    contagemDia.set(chave, (contagemDia.get(chave) ?? 0) + 1);
  }

  const porDia: Graficos['porDia'] = [];
  for (let t = inicio.getTime(); t <= fim.getTime(); t += DIA_MS) {
    const dia = new Date(t);
    const chave = dia.toISOString().slice(0, 10);
    porDia.push({ data: chave, curta: formatar(dia), total: contagemDia.get(chave) ?? 0 });
  }

  const porTipo = TIPOS.map((tipo) => ({
    rotulo: ROTULO_TIPO[tipo],
    total: chamados.filter((c) => c.tipo === tipo).length,
  })).sort((a, b) => b.total - a.total);

  const porTecnico = new Map<string, number>();
  for (const c of chamados) {
    const nome = c.tecnico_nome ?? 'Sem responsável';
    porTecnico.set(nome, (porTecnico.get(nome) ?? 0) + 1);
  }
  const porResponsavel = [...porTecnico].map(([rotulo, total]) => ({ rotulo, total })).sort((a, b) => b.total - a.total);

  return {
    porDia,
    porDiaPeriodo: `${formatar(inicio, true)} a ${formatar(fim, true)}`,
    porDiaCortado: cortado,
    porTipo,
    porResponsavel,
  };
}
