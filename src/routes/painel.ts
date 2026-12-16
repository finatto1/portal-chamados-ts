// PainelController — área da TI
import { Router, type NextFunction, type Request, type Response } from 'express';
import { sql } from 'kysely';
import { db, ROTULO_STATUS, STATUS, type Chamado } from '../db.js';
import { duracao, indicadores, minutosAteResolver, prazo, situacaoPrazo, sqlAtrasados } from '../prazos.js';
import { dataHora } from '../views.js';

const ROTULO_TIPO: Record<Chamado['tipo'], string> = {
  computador: 'Computador', impressora: 'Impressora', internet: 'Internet', sistema: 'Sistema', email: 'E-mail', outros: 'Outros',
};
const ROTULO_URGENCIA: Record<Chamado['urgencia'], string> = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
import {
  anexosDo,
  chamadosComTecnico,
  historicosDo,
  ordemDoPainel,
  registrarAtribuicao,
  registrarStatus,
  tecnicos,
} from '../chamados.js';
import { montarGraficos } from '../graficos.js';
import { flash, voltar, voltarComErros } from '../http/sessao.js';
import { atribuicaoSchema, respostaSchema, statusSchema, validar } from '../validacao.js';

export const painelRoutes = Router();

/** Aceita só datas reais no formato AAAA-MM-DD (ex.: recusa 2026-13-99). */
function dataValida(valor: string | undefined): valor is string {
  if (!valor || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().startsWith(valor);
}

declare global {
  namespace Express {
    interface Locals {
      chamado: Chamado;
    }
  }
}

/** Route model binding: /ti/chamados/{chamado} -> Chamado::findOrFail($id) */
painelRoutes.param('chamado', async (req: Request, res: Response, next: NextFunction, id: string) => {
  const chamado = /^\d+$/.test(id)
    ? await db.selectFrom('chamados').selectAll().where('id', '=', Number(id)).executeTakeFirst()
    : undefined;

  if (!chamado) {
    res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Chamado não encontrado.' });
    return;
  }
  res.locals.chamado = chamado;
  next();
});

/** Chamados com os filtros e a ordem escolhidos na tela (usado no painel e nas exportações). */
function consultaFiltrada(req: Request) {
  const { status, responsavel, busca, de, ate, ordem } = req.query as Record<string, string | undefined>;
  let query = chamadosComTecnico();

  if (status === 'atrasados') {
    query = query.where(sqlAtrasados);
  } else if (status && (STATUS as readonly string[]).includes(status)) {
    query = query.where('c.status', '=', status as Chamado['status']);
  }

  if (responsavel === 'meus') query = query.where('c.tecnico_id', '=', req.user!.id);
  else if (responsavel === 'sem') query = query.where('c.tecnico_id', 'is', null);
  else if (responsavel && /^\d+$/.test(responsavel)) query = query.where('c.tecnico_id', '=', Number(responsavel));

  if (busca) {
    const termo = `%${busca}%`;
    query = query.where((eb) =>
      eb.or([eb('c.protocolo', 'like', termo), eb('c.nome', 'like', termo), eb('c.setor', 'like', termo)]),
    );
  }

  // Período de abertura (de / até), no formato do <input type="date">
  if (dataValida(de)) query = query.where(sql<string>`DATE(c.created_at)`, '>=', de);
  if (dataValida(ate)) query = query.where(sql<string>`DATE(c.created_at)`, '<=', ate);

  // Padrão: mais recentes primeiro
  if (ordem === 'antigos') {
    query = query.orderBy('c.created_at', 'asc').orderBy('c.id', 'asc');
  } else if (ordem === 'prioridade') {
    query = query.orderBy(ordemDoPainel.resolvidosPorUltimo).orderBy(ordemDoPainel.urgencia).orderBy('c.created_at', 'desc');
  } else {
    query = query.orderBy('c.created_at', 'desc').orderBy('c.id', 'desc');
  }

  return query;
}

painelRoutes.get('/ti', async (req, res) => {
  const { de, ate } = req.query as Record<string, string | undefined>;

  const [chamados, contagem, listaTecnicos] = await Promise.all([
    consultaFiltrada(req).execute(),
    db
      .selectFrom('chamados')
      .select(['status', (eb) => eb.fn.countAll<number>().as('total')])
      .groupBy('status')
      .execute(),
    tecnicos(),
  ]);

  const porStatus = Object.fromEntries(contagem.map((c) => [c.status, Number(c.total)]));

  res.render('painel/index', {
    chamados,
    graficos: montarGraficos(chamados, dataValida(de) ? de : undefined, dataValida(ate) ? ate : undefined),
    indicadores: indicadores(chamados),
    tecnicos: listaTecnicos,
    total: contagem.reduce((s, c) => s + Number(c.total), 0),
    abertos: porStatus.aberto ?? 0,
    emAtendimento: porStatus.em_atendimento ?? 0,
    resolvidos: porStatus.resolvido ?? 0,
  });
});

/** Campo de CSV: entre aspas quando precisa (como o fputcsv do PHP). */
function campoCsv(valor: string): string {
  return /[";\r\n]/.test(valor) || valor.includes(' ') ? `"${valor.replaceAll('"', '""')}"` : valor;
}

/** Planilha CSV dos chamados filtrados (abre no Excel). */
painelRoutes.get('/ti/relatorio.csv', async (req, res) => {
  const chamados = await consultaFiltrada(req).execute();
  const linhas = [
    ['Protocolo', 'Aberto em', 'Servidor', 'Secretaria/setor', 'Local', 'Telefone', 'Tipo', 'Urgência', 'Status',
      'Responsável', 'Prazo', 'Resolvido em', 'Tempo de resolução', 'Situação do prazo', 'Descrição'],
    ...chamados.map((c) => [
      c.protocolo,
      dataHora(c.created_at),
      c.nome,
      c.setor,
      c.local,
      c.telefone,
      ROTULO_TIPO[c.tipo],
      ROTULO_URGENCIA[c.urgencia],
      ROTULO_STATUS[c.status],
      c.tecnico_nome ?? 'Sem responsável',
      dataHora(prazo(c)),
      dataHora(c.resolvido_em),
      c.resolvido_em ? duracao(minutosAteResolver(c)) : '',
      situacaoPrazo(c).texto,
      c.descricao,
    ]),
  ];

  // Data/hora de Brasília no nome do arquivo: chamados-2026-12-16-143121.csv
  const agora = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' })
    .format(new Date())
    .replace(' ', '-')
    .replaceAll(':', '');
  res.set({
    'Content-Type': 'text/csv; charset=UTF-8',
    'Content-Disposition': `attachment; filename=chamados-${agora}.csv`,
  });
  // BOM: acentos certos no Excel
  res.send('\uFEFF' + linhas.map((l) => l.map(campoCsv).join(';')).join('\n') + '\n');
});

/** Relatório para imprimir ou salvar como PDF pelo navegador. */
painelRoutes.get('/ti/relatorio', async (req, res) => {
  const { status, responsavel, busca, de, ate } = req.query as Record<string, string | undefined>;
  const chamados = await consultaFiltrada(req).execute();

  // Texto dos filtros aplicados, para o cabeçalho
  const filtros: string[] = [];
  const formatarDia = (d: string) => d.split('-').reverse().join('/');
  if (dataValida(de) || dataValida(ate)) {
    filtros.push(`Período: ${dataValida(de) ? formatarDia(de) : 'início'} a ${dataValida(ate) ? formatarDia(ate) : 'hoje'}`);
  }
  if (status === 'atrasados') filtros.push('Somente atrasados');
  else if (status && status in ROTULO_STATUS) filtros.push(`Status: ${ROTULO_STATUS[status as Chamado['status']]}`);
  if (responsavel === 'meus') filtros.push(`Responsável: ${req.user!.name}`);
  else if (responsavel === 'sem') filtros.push('Sem responsável');
  else if (responsavel && /^\d+$/.test(responsavel)) {
    const tecnico = await db.selectFrom('users').select('name').where('id', '=', Number(responsavel)).executeTakeFirst();
    filtros.push(`Responsável: ${tecnico?.name ?? '—'}`);
  }
  if (busca) filtros.push(`Busca: "${busca}"`);

  res.render('painel/relatorio', {
    chamados,
    indicadores: indicadores(chamados),
    filtros,
    rotulos: { status: ROTULO_STATUS, tipo: ROTULO_TIPO, urgencia: ROTULO_URGENCIA },
  });
});

painelRoutes.get('/ti/chamados/:chamado', async (_req, res) => {
  const chamado = res.locals.chamado;
  const [historicos, listaTecnicos, anexos] = await Promise.all([historicosDo(chamado.id), tecnicos(), anexosDo(chamado.id)]);
  const tecnicoNome = listaTecnicos.find((t) => t.id === chamado.tecnico_id)?.name ?? null;

  res.render('painel/show', { chamado, historicos, anexos, tecnicos: listaTecnicos, tecnicoNome });
});

painelRoutes.post('/ti/chamados/:chamado/respostas', async (req, res) => {
  const chamado = res.locals.chamado;
  const destino = `/ti/chamados/${chamado.id}`;

  const v = validar(respostaSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, destino);

  await db.transaction().execute(async (trx) => {
    const agora = new Date();
    await trx
      .insertInto('chamado_historicos')
      .values({ chamado_id: chamado.id, user_id: req.user!.id, tipo: 'resposta', mensagem: v.dados.mensagem, created_at: agora, updated_at: agora })
      .execute();

    await registrarStatus(trx, chamado, v.dados.status, req.user!.id);

    // $chamado->touch()
    await trx.updateTable('chamados').set({ updated_at: new Date() }).where('id', '=', chamado.id).execute();
  });

  flash(req, { sucesso: 'Resposta registrada.' });
  res.redirect(destino);
});

painelRoutes.patch('/ti/chamados/:chamado/status', async (req, res) => {
  const chamado = res.locals.chamado;
  const v = validar(statusSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, '/ti');

  await db.transaction().execute((trx) => registrarStatus(trx, chamado, v.dados.status, req.user!.id));

  flash(req, { sucesso: `Chamado ${chamado.protocolo} atualizado.` });
  voltar(req, res, '/ti');
});

painelRoutes.patch('/ti/chamados/:chamado/responsavel', async (req, res) => {
  const chamado = res.locals.chamado;
  const v = validar(atribuicaoSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, '/ti');

  const tecnicoId = v.dados.tecnico_id;

  // Rule::exists('users', 'id')->where('perfil', 'ti')
  if (tecnicoId !== null) {
    const tecnico = await db
      .selectFrom('users')
      .select('id')
      .where('id', '=', tecnicoId)
      .where('perfil', '=', 'ti')
      .executeTakeFirst();
    if (!tecnico) return voltarComErros(req, res, ['Selecione um técnico válido.'], '/ti');
  }

  await db.transaction().execute((trx) => registrarAtribuicao(trx, chamado, tecnicoId, req.user!.id));

  flash(req, { sucesso: `Responsável do chamado ${chamado.protocolo} atualizado.` });
  voltar(req, res, '/ti');
});
