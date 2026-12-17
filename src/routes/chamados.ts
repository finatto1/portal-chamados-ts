// ChamadoController — área do servidor
import { Router, type Request, type Response } from 'express';
import { db } from '../db.js';
import { lerFormularioComFotos, salvarFotos, validarFotos } from '../anexos.js';
import { anexosDo, chamadosComTecnico, gerarProtocolo, historicosDo } from '../chamados.js';
import { verificarCsrf, voltarComErros } from '../http/sessao.js';
import { novoChamadoSchema, validar } from '../validacao.js';

export const chamadoRoutes = Router();

chamadoRoutes.get('/meus-chamados', async (req, res) => {
  const chamados = await db
    .selectFrom('chamados')
    .selectAll()
    .where('user_id', '=', req.user!.id)
    .orderBy('created_at', 'desc')
    .execute();

  res.render('chamados/meus', { chamados });
});

chamadoRoutes.get('/chamados/novo', (_req, res) => res.render('chamados/create'));

// Formulário com fotos: o multer lê o corpo e só depois o token CSRF é conferido
chamadoRoutes.post('/chamados', lerFormularioComFotos, verificarCsrf, async (req, res) => {
  const criado = await criarChamado(req, res, req.user!.id, '/chamados/novo');
  if (criado) res.redirect(`/chamados/${criado.protocolo}`);
});

/**
 * Valida o formulário (já lido pelo multer) e grava o chamado, com patrimônio e fotos,
 * na conta do solicitante. Com erro, já redireciona de volta e devolve null.
 * Usado pelo servidor (/chamados) e pela TI (/ti/chamados).
 */
export async function criarChamado(
  req: Request,
  res: Response,
  solicitanteId: number,
  destinoErro: string,
): Promise<{ id: number; protocolo: string } | null> {
  const errosFotos = validarFotos(req, res);
  if (res.locals.erroUpload) {
    voltarComErros(req, res, errosFotos, destinoErro);
    return null;
  }

  const v = validar(novoChamadoSchema, req.body);
  const erros = [...(v.ok ? [] : v.erros), ...errosFotos];
  if (!v.ok || erros.length) {
    voltarComErros(req, res, erros, destinoErro);
    return null;
  }

  // Patrimônio (opcional): liga o chamado ao equipamento cadastrado pela TI
  const { patrimonio, ...dados } = v.dados;
  let equipamentoId: number | null = null;
  if (patrimonio) {
    const equipamento = await db.selectFrom('equipamentos').select('id').where('patrimonio', '=', patrimonio).executeTakeFirst();
    if (!equipamento) {
      voltarComErros(
        req,
        res,
        [`Não encontramos o patrimônio ${patrimonio}. Confira o número da etiqueta ou deixe o campo em branco.`],
        destinoErro,
      );
      return null;
    }
    equipamentoId = equipamento.id;
  }

  const agora = new Date();
  const protocolo = gerarProtocolo();

  const id = await db.transaction().execute(async (trx) => {
    const resultado = await trx
      .insertInto('chamados')
      .values({
        ...dados,
        protocolo,
        user_id: solicitanteId,
        tecnico_id: null,
        equipamento_id: equipamentoId,
        resolvido_em: null,
        created_at: agora,
        updated_at: agora,
      })
      .executeTakeFirstOrThrow();

    // Fotos/prints: gravadas fora da pasta pública
    await salvarFotos(trx, req, Number(resultado.insertId));
    return Number(resultado.insertId);
  });

  return { id, protocolo };
}

chamadoRoutes.get('/consultar', async (req, res) => {
  const protocolo = String(req.query.protocolo ?? '').trim().toUpperCase();
  let chamado = null;
  let historicos: Awaited<ReturnType<typeof historicosDo>> = [];
  let anexos: Awaited<ReturnType<typeof anexosDo>> = [];

  if (protocolo !== '') {
    chamado =
      (await chamadosComTecnico()
        .where('c.protocolo', '=', protocolo)
        .where('c.user_id', '=', req.user!.id)
        .executeTakeFirst()) ?? null;

    if (chamado) [historicos, anexos] = await Promise.all([historicosDo(chamado.id), anexosDo(chamado.id)]);
  }

  res.render('chamados/consultar', {
    chamado,
    historicos,
    anexos,
    protocolo,
    naoEncontrado: protocolo !== '' && chamado === null,
  });
});

chamadoRoutes.get('/chamados/:protocolo', async (req, res) => {
  const chamado = await chamadosComTecnico()
    .where('c.protocolo', '=', req.params.protocolo)
    .where('c.user_id', '=', req.user!.id)
    .executeTakeFirst();

  if (!chamado) return res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Chamado não encontrado.' });

  res.render('chamados/show', { chamado, anexos: await anexosDo(chamado.id) });
});
