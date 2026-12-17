// RespostaProntaController — textos padrão que a TI insere na resposta ao servidor
import { Router, type NextFunction, type Request, type Response } from 'express';
import { sql } from 'kysely';
import { db, type RespostaPronta } from '../db.js';
import { flash, voltarComErros } from '../http/sessao.js';
import { respostaProntaSchema, validar } from '../validacao.js';

export const respostaRoutes = Router();

/** Mesmos tipos de problema do chamado. */
export const ROTULO_TIPO_PROBLEMA: Record<string, string> = {
  computador: 'Computador',
  impressora: 'Impressora',
  internet: 'Internet',
  sistema: 'Sistema',
  email: 'E-mail',
  outros: 'Outros',
};

/** Campos que podem aparecer no texto e são trocados ao inserir na resposta. */
export const VARIAVEIS: Record<string, string> = {
  '{nome}': 'nome do servidor',
  '{protocolo}': 'número do protocolo',
  '{local}': 'local/sala do chamado',
  '{tecnico}': 'seu nome',
};

declare global {
  namespace Express {
    interface Locals {
      resposta: RespostaPronta;
    }
  }
}

respostaRoutes.param('resposta', async (_req: Request, res: Response, next: NextFunction, id: string) => {
  const resposta = /^\d+$/.test(id)
    ? await db.selectFrom('respostas_prontas').selectAll().where('id', '=', Number(id)).executeTakeFirst()
    : undefined;

  if (!resposta) {
    res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Resposta pronta não encontrada.' });
    return;
  }
  res.locals.resposta = resposta;
  next();
});

respostaRoutes.get('/ti/respostas-prontas', async (_req, res) => {
  // Gerais primeiro, depois agrupadas por tipo de problema
  const respostas = await db
    .selectFrom('respostas_prontas')
    .selectAll()
    .orderBy(sql`tipo IS NOT NULL`)
    .orderBy('tipo')
    .orderBy('titulo')
    .execute();

  const grupos = new Map<string, RespostaPronta[]>();
  for (const r of respostas) {
    const chave = r.tipo ?? '';
    grupos.set(chave, [...(grupos.get(chave) ?? []), r]);
  }

  res.render('respostas/index', { grupos: [...grupos.entries()], tipos: ROTULO_TIPO_PROBLEMA });
});

respostaRoutes.get('/ti/respostas-prontas/novo', (_req, res) => {
  res.render('respostas/form', { resposta: null, tipos: ROTULO_TIPO_PROBLEMA, variaveis: VARIAVEIS });
});

respostaRoutes.post('/ti/respostas-prontas', async (req, res) => {
  const v = validar(respostaProntaSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, '/ti/respostas-prontas/novo');

  const agora = new Date();
  await db
    .insertInto('respostas_prontas')
    .values({ ...v.dados, user_id: req.user!.id, created_at: agora, updated_at: agora })
    .execute();

  flash(req, { sucesso: 'Resposta pronta cadastrada.' });
  res.redirect('/ti/respostas-prontas');
});

respostaRoutes.get('/ti/respostas-prontas/:resposta/editar', (_req, res) => {
  res.render('respostas/form', { resposta: res.locals.resposta, tipos: ROTULO_TIPO_PROBLEMA, variaveis: VARIAVEIS });
});

respostaRoutes.put('/ti/respostas-prontas/:resposta', async (req, res) => {
  const resposta = res.locals.resposta;
  const v = validar(respostaProntaSchema, req.body);
  if (!v.ok) return voltarComErros(req, res, v.erros, `/ti/respostas-prontas/${resposta.id}/editar`);

  await db
    .updateTable('respostas_prontas')
    .set({ ...v.dados, updated_at: new Date() })
    .where('id', '=', resposta.id)
    .execute();

  flash(req, { sucesso: 'Resposta pronta atualizada.' });
  res.redirect('/ti/respostas-prontas');
});

respostaRoutes.delete('/ti/respostas-prontas/:resposta', async (req, res) => {
  const resposta = res.locals.resposta;
  await db.deleteFrom('respostas_prontas').where('id', '=', resposta.id).execute();

  flash(req, { sucesso: `Resposta "${resposta.titulo}" excluída.` });
  res.redirect('/ti/respostas-prontas');
});
