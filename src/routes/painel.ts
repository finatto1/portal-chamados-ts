// PainelController — área da TI
import { Router, type NextFunction, type Request, type Response } from 'express';
import { sql } from 'kysely';
import { db, ROTULO_STATUS, STATUS, type Chamado } from '../db.js';
import { duracao, indicadores, minutosAteResolver, prazo, situacaoPrazo, sqlAtrasados } from '../prazos.js';
import { dataHora } from '../views.js';
import { paginar, urlComQuery } from '../paginacao.js';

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
import { flash, verificarCsrf, voltar, voltarComErros } from '../http/sessao.js';
import { lerFormularioComFotos } from '../anexos.js';
import { criarChamado } from './chamados.js';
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

/** Colunas da tabela que ordenam ao clicar no cabeçalho, com a direção do 1º clique. */
const COLUNAS = {
  id: ['ID', 'desc'],
  protocolo: ['Protocolo', 'asc'],
  servidor: ['Servidor', 'asc'],
  problema: ['Problema', 'asc'],
  urgencia: ['Urgência', 'desc'],
  status: ['Status', 'asc'],
  responsavel: ['Responsável', 'asc'],
  aberto: ['Aberto em / prazo', 'desc'],
} as const;

type Coluna = keyof typeof COLUNAS;
type Direcao = 'asc' | 'desc';

/** Coluna e direção escolhidas no cabeçalho (?coluna=urgencia&direcao=desc), ou null. */
function ordemDaTabela(req: Request): { coluna: Coluna; direcao: Direcao } | null {
  const coluna = req.query.coluna;
  if (typeof coluna !== 'string' || !(coluna in COLUNAS)) return null;
  return { coluna: coluna as Coluna, direcao: req.query.direcao === 'asc' ? 'asc' : 'desc' };
}

/** Cabeçalhos da tabela: link de cada coluna e qual está ordenando (para a seta). */
function cabecalhos(req: Request) {
  let atual = ordemDaTabela(req);
  // Sem clique no cabeçalho, a seta segue o campo "Ordem" dos filtros
  if (!atual && req.query.ordem !== 'prioridade') {
    atual = { coluna: 'aberto', direcao: req.query.ordem === 'antigos' ? 'asc' : 'desc' };
  }

  return (Object.entries(COLUNAS) as [Coluna, readonly [string, Direcao]][]).map(([coluna, [rotulo, primeira]]) => {
    const ativa = atual?.coluna === coluna;
    const proxima: Direcao = ativa ? (atual!.direcao === 'asc' ? 'desc' : 'asc') : primeira;
    return {
      coluna,
      rotulo,
      ariaSort: ativa ? (atual!.direcao === 'asc' ? 'ascending' : 'descending') : null,
      url: urlComQuery(req, { coluna, direcao: proxima, page: null }),
    };
  });
}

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

  // Clique no cabeçalho da tabela tem prioridade sobre o campo "Ordem"
  const porColuna = ordemDaTabela(req);
  if (porColuna) {
    const d = porColuna.direcao;
    switch (porColuna.coluna) {
      case 'id': query = query.orderBy('c.id', d); break;
      case 'protocolo': query = query.orderBy('c.protocolo', d); break;
      case 'servidor': query = query.orderBy('c.nome', d); break;
      case 'problema': query = query.orderBy('c.tipo', d); break;
      // Urgência e status pela ordem de importância, não pela ordem alfabética
      case 'urgencia':
        query = query.orderBy(sql`CASE c.urgencia WHEN 'baixa' THEN 1 WHEN 'media' THEN 2 ELSE 3 END`, d);
        break;
      case 'status':
        query = query.orderBy(sql`CASE c.status WHEN 'aberto' THEN 1 WHEN 'em_atendimento' THEN 2 ELSE 3 END`, d);
        break;
      // Sem responsável sempre no fim
      case 'responsavel': query = query.orderBy(sql`c.tecnico_id IS NULL`).orderBy('t.name', d); break;
      case 'aberto': query = query.orderBy('c.created_at', d); break;
    }
    // Desempate estável entre páginas
    if (porColuna.coluna !== 'id') query = query.orderBy('c.id', d);
  } else if (ordem === 'antigos') {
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

  // Indicadores e gráficos usam todos os chamados do filtro; a tabela mostra uma página por vez
  const [todos, contagem, listaTecnicos] = await Promise.all([
    consultaFiltrada(req).execute(),
    db
      .selectFrom('chamados')
      .select(['status', (eb) => eb.fn.countAll<number>().as('total')])
      .groupBy('status')
      .execute(),
    tecnicos(),
  ]);

  const porStatus = Object.fromEntries(contagem.map((c) => [c.status, Number(c.total)]));
  const paginador = paginar(req, todos.length);

  res.render('painel/index', {
    chamados: todos.slice(paginador.offset, paginador.offset + paginador.porPagina),
    paginador,
    cabecalhos: cabecalhos(req),
    graficos: montarGraficos(todos, dataValida(de) ? de : undefined, dataValida(ate) ? ate : undefined),
    indicadores: indicadores(todos),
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
    ['Protocolo', 'Aberto em', 'Servidor', 'Secretaria/setor', 'Local', 'Telefone', 'Tipo', 'Patrimônio', 'Equipamento', 'Urgência', 'Status',
      'Responsável', 'Prazo', 'Resolvido em', 'Tempo de resolução', 'Situação do prazo', 'Descrição'],
    ...chamados.map((c) => [
      c.protocolo,
      dataHora(c.created_at),
      c.nome,
      c.setor,
      c.local,
      c.telefone,
      ROTULO_TIPO[c.tipo],
      c.equipamento_patrimonio ?? '',
      c.equipamento_descricao ?? '',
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

/** Formulário da TI: abre para si mesmo ou em nome de um servidor (atendimento por telefone/balcão). */
painelRoutes.get('/ti/chamados/novo', async (_req, res) => {
  const servidores = await db
    .selectFrom('users')
    .select(['id', 'name', 'setor', 'telefone'])
    .where('perfil', '=', 'servidor')
    .orderBy('name')
    .execute();

  res.render('chamados/create', { paraTi: true, servidores });
});

painelRoutes.post('/ti/chamados', lerFormularioComFotos, verificarCsrf, async (req, res) => {
  const tecnico = req.user!;
  const id = String(req.body?.solicitante_id ?? '').trim();

  // Sem solicitante = "Eu mesmo": o chamado fica na conta do técnico
  let solicitante: { id: number; name: string } = tecnico;
  if (id !== '') {
    const servidor = /^\d+$/.test(id)
      ? await db.selectFrom('users').select(['id', 'name']).where('id', '=', Number(id)).where('perfil', '=', 'servidor').executeTakeFirst()
      : undefined;
    if (!servidor) return voltarComErros(req, res, ['Selecione um servidor válido como solicitante.'], '/ti/chamados/novo');
    solicitante = servidor;
  }

  const criado = await criarChamado(req, res, solicitante.id, '/ti/chamados/novo');
  if (!criado) return;

  const proprio = solicitante.id === tecnico.id;
  const agora = new Date();
  await db
    .insertInto('chamado_historicos')
    .values({
      chamado_id: criado.id,
      user_id: tecnico.id,
      tipo: 'abertura',
      mensagem: proprio
        ? `Chamado registrado por ${tecnico.name} (TI).`
        : `Chamado registrado por ${tecnico.name} (TI) em nome de ${solicitante.name}.`,
      created_at: agora,
      updated_at: agora,
    })
    .execute();

  flash(req, { sucesso: `Chamado ${criado.protocolo} aberto${proprio ? '.' : ` em nome de ${solicitante.name}.`}` });
  res.redirect(`/ti/chamados/${criado.id}`);
});

painelRoutes.get('/ti/chamados/:chamado', async (_req, res) => {
  const chamado = res.locals.chamado;
  const [historicos, listaTecnicos, anexos, respostas, equipamentos, equipamento] = await Promise.all([
    historicosDo(chamado.id),
    tecnicos(),
    anexosDo(chamado.id),
    db.selectFrom('respostas_prontas').selectAll().orderBy('titulo').execute(),
    db.selectFrom('equipamentos').select(['patrimonio', 'descricao', 'setor']).where('ativo', '=', 1).orderBy('patrimonio').execute(),
    chamado.equipamento_id
      ? db.selectFrom('equipamentos').selectAll().where('id', '=', chamado.equipamento_id).executeTakeFirst()
      : undefined,
  ]);
  const tecnicoNome = listaTecnicos.find((t) => t.id === chamado.tecnico_id)?.name ?? null;

  const chamadosDoEquipamento = equipamento
    ? Number(
        (await db
          .selectFrom('chamados')
          .select((eb) => eb.fn.countAll<number>().as('total'))
          .where('equipamento_id', '=', equipamento.id)
          .executeTakeFirstOrThrow()).total,
      )
    : 0;

  res.render('painel/show', {
    chamado,
    historicos,
    anexos,
    tecnicos: listaTecnicos,
    tecnicoNome,
    equipamento: equipamento ?? null,
    chamadosDoEquipamento,
    equipamentos,
    // Respostas prontas do mesmo tipo do problema aparecem primeiro
    respostasDoTipo: respostas.filter((r) => r.tipo === chamado.tipo),
    respostasGerais: respostas.filter((r) => r.tipo !== chamado.tipo),
  });
});

/** Liga o chamado a um equipamento pelo número de patrimônio (em branco = desliga). */
painelRoutes.patch('/ti/chamados/:chamado/equipamento', async (req, res) => {
  const chamado = res.locals.chamado;
  const destino = `/ti/chamados/${chamado.id}`;
  const patrimonio = String(req.body?.patrimonio ?? '').trim();

  if (patrimonio.length > 30) {
    return voltarComErros(req, res, ['O número de patrimônio deve ter no máximo 30 caracteres.'], destino);
  }

  const equipamento = patrimonio
    ? await db.selectFrom('equipamentos').selectAll().where('patrimonio', '=', patrimonio).executeTakeFirst()
    : null;

  if (patrimonio && !equipamento) {
    return voltarComErros(req, res, [`Patrimônio ${patrimonio} não está cadastrado. Cadastre em Equipamentos primeiro.`], destino);
  }

  const novoId = equipamento?.id ?? null;
  if (chamado.equipamento_id === novoId) return voltar(req, res, destino);

  await db.transaction().execute(async (trx) => {
    const agora = new Date();
    await trx.updateTable('chamados').set({ equipamento_id: novoId, updated_at: agora }).where('id', '=', chamado.id).execute();
    await trx
      .insertInto('chamado_historicos')
      .values({
        chamado_id: chamado.id,
        user_id: req.user!.id,
        tipo: 'equipamento',
        mensagem: equipamento
          ? `Equipamento vinculado: ${equipamento.patrimonio} · ${equipamento.descricao}.`
          : 'Equipamento desvinculado do chamado.',
        created_at: agora,
        updated_at: agora,
      })
      .execute();
  });

  flash(req, { sucesso: 'Equipamento do chamado atualizado.' });
  voltar(req, res, destino);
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
