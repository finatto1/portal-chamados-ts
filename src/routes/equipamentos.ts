// EquipamentoController — inventário por número de patrimônio (área da TI)
import { Router, type NextFunction, type Request, type Response } from 'express';
import { sql } from 'kysely';
import { db, ROTULO_TIPO_EQUIPAMENTO, TIPOS_EQUIPAMENTO, type Equipamento } from '../db.js';
import { flash, voltarComErros } from '../http/sessao.js';
import { paginar } from '../paginacao.js';
import { equipamentoSchema, validar } from '../validacao.js';

export const equipamentoRoutes = Router();

declare global {
  namespace Express {
    interface Locals {
      equipamento: Equipamento;
    }
  }
}

/** Route model binding: /ti/equipamentos/{equipamento} */
equipamentoRoutes.param('equipamento', async (_req: Request, res: Response, next: NextFunction, id: string) => {
  const equipamento = /^\d+$/.test(id)
    ? await db.selectFrom('equipamentos').selectAll().where('id', '=', Number(id)).executeTakeFirst()
    : undefined;

  if (!equipamento) {
    res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Equipamento não encontrado.' });
    return;
  }
  res.locals.equipamento = equipamento;
  next();
});

equipamentoRoutes.get('/ti/equipamentos', async (req, res) => {
  const { busca, tipo, situacao, ordem } = req.query as Record<string, string | undefined>;

  // withCount('chamados') + withMax('chamados', 'created_at')
  let query = db
    .selectFrom('equipamentos as e')
    .leftJoin('chamados as c', 'c.equipamento_id', 'e.id')
    .selectAll('e')
    .select([
      (eb) => eb.fn.count<number>('c.id').as('chamados_count'),
      (eb) => eb.fn.max('c.created_at').as('ultimo_chamado'),
    ])
    .groupBy('e.id');

  if (busca) {
    const termo = `%${busca}%`;
    query = query.where((eb) =>
      eb.or([
        eb('e.patrimonio', 'like', termo),
        eb('e.descricao', 'like', termo),
        eb('e.setor', 'like', termo),
        eb('e.local', 'like', termo),
      ]),
    );
  }

  if (tipo && (TIPOS_EQUIPAMENTO as readonly string[]).includes(tipo)) {
    query = query.where('e.tipo', '=', tipo as Equipamento['tipo']);
  }

  // Padrão: só os em uso
  if (situacao === 'inativos') query = query.where('e.ativo', '=', 0);
  else if (situacao !== 'todos') query = query.where('e.ativo', '=', 1);

  // Padrão: os que mais tiveram chamados primeiro
  if (ordem === 'patrimonio') query = query.orderBy('e.patrimonio');
  else if (ordem === 'recentes') query = query.orderBy(sql`ultimo_chamado`, 'desc').orderBy('e.patrimonio');
  else query = query.orderBy(sql`chamados_count`, 'desc').orderBy('e.patrimonio');

  const todos = await query.execute();
  const paginador = paginar(req, todos.length);

  res.render('equipamentos/index', {
    equipamentos: todos.slice(paginador.offset, paginador.offset + paginador.porPagina).map((e) => ({
      ...e,
      chamados_count: Number(e.chamados_count),
    })),
    paginador,
    tipos: ROTULO_TIPO_EQUIPAMENTO,
  });
});

equipamentoRoutes.get('/ti/equipamentos/novo', (_req, res) => {
  res.render('equipamentos/form', { equipamento: null, tipos: ROTULO_TIPO_EQUIPAMENTO });
});

/** Patrimônio já usado por outro equipamento? (Rule::unique(...)->ignore($equipamento)) */
async function patrimonioEmUso(patrimonio: string, ignorarId?: number): Promise<boolean> {
  let q = db.selectFrom('equipamentos').select('id').where('patrimonio', '=', patrimonio);
  if (ignorarId) q = q.where('id', '!=', ignorarId);
  return (await q.executeTakeFirst()) !== undefined;
}

equipamentoRoutes.post('/ti/equipamentos', async (req, res) => {
  const v = validar(equipamentoSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, '/ti/equipamentos/novo');
  if (await patrimonioEmUso(v.dados.patrimonio)) {
    return voltarComErros(req, res, ['Já existe um equipamento com este número de patrimônio.'], '/ti/equipamentos/novo');
  }

  const agora = new Date();
  const r = await db
    .insertInto('equipamentos')
    .values({ ...v.dados, created_at: agora, updated_at: agora })
    .executeTakeFirstOrThrow();

  flash(req, { sucesso: `Equipamento ${v.dados.patrimonio} cadastrado.` });
  res.redirect(`/ti/equipamentos/${Number(r.insertId)}`);
});

equipamentoRoutes.get('/ti/equipamentos/:equipamento', async (req, res) => {
  const equipamento = res.locals.equipamento;

  const todos = await db
    .selectFrom('chamados as c')
    .leftJoin('users as t', 't.id', 'c.tecnico_id')
    .select(['c.id', 'c.protocolo', 'c.created_at', 'c.tipo', 'c.descricao', 'c.status', 't.name as tecnico_nome'])
    .where('c.equipamento_id', '=', equipamento.id)
    .orderBy('c.created_at', 'desc')
    .execute();

  const paginador = paginar(req, todos.length);

  res.render('equipamentos/show', {
    equipamento,
    tipoLegivel: ROTULO_TIPO_EQUIPAMENTO[equipamento.tipo] ?? equipamento.tipo,
    chamados: todos.slice(paginador.offset, paginador.offset + paginador.porPagina),
    paginador,
  });
});

equipamentoRoutes.get('/ti/equipamentos/:equipamento/editar', (_req, res) => {
  res.render('equipamentos/form', { equipamento: res.locals.equipamento, tipos: ROTULO_TIPO_EQUIPAMENTO });
});

equipamentoRoutes.put('/ti/equipamentos/:equipamento', async (req, res) => {
  const equipamento = res.locals.equipamento;
  const destino = `/ti/equipamentos/${equipamento.id}/editar`;

  const v = validar(equipamentoSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, destino);
  if (await patrimonioEmUso(v.dados.patrimonio, equipamento.id)) {
    return voltarComErros(req, res, ['Já existe um equipamento com este número de patrimônio.'], destino);
  }

  await db
    .updateTable('equipamentos')
    .set({ ...v.dados, updated_at: new Date() })
    .where('id', '=', equipamento.id)
    .execute();

  flash(req, { sucesso: 'Equipamento atualizado.' });
  res.redirect(`/ti/equipamentos/${equipamento.id}`);
});
