// Fotos/prints anexados ao abrir um chamado.
// No Laravel: validação 'fotos.*' no ChamadoController, Storage::disk('local') e ChamadoController::anexo.
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { db, type Transaction } from './db.js';

export const MAX_FOTOS = 3;
export const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Pasta onde ficam os arquivos. Os caminhos gravados no banco são relativos a ela
 * (ex.: anexos/12/abc.png), no mesmo formato do Laravel. Para ver também as fotos
 * enviadas pelo Laravel, aponte ANEXOS_DIR para ../portal-chamados/storage/app/private.
 */
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PASTA_ANEXOS = path.resolve(raiz, process.env.ANEXOS_DIR ?? 'storage');

/** Lê o multipart do formulário em memória (os arquivos só vão para o disco depois de validados). */
const leitor = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8', // nomes com acento (ex.: "impressão.png") chegam em UTF-8
  limits: { fileSize: MAX_BYTES, files: MAX_FOTOS, fields: 30 },
}).array('fotos', MAX_FOTOS);

/** Middleware: lê o formulário com arquivos e transforma erros do multer em mensagens em português. */
export function lerFormularioComFotos(req: Request, res: Response, next: NextFunction): void {
  leitor(req, res, (erro: unknown) => {
    res.locals.multipartLido = true; // libera a verificação de CSRF que vem logo depois
    if (erro instanceof multer.MulterError) {
      const mensagem =
        erro.code === 'LIMIT_FILE_SIZE'
          ? `Cada imagem deve ter no máximo ${MAX_BYTES / 1024 / 1024} MB.`
          : erro.code === 'LIMIT_FILE_COUNT' || erro.code === 'LIMIT_UNEXPECTED_FILE'
            ? `Envie no máximo ${MAX_FOTOS} imagens.`
            : 'Não foi possível enviar as imagens. Tente novamente.';
      res.locals.erroUpload = mensagem;
      req.body ??= {};
      return next();
    }
    next(erro as Error | undefined);
  });
}

/** Tipo real da imagem pelos primeiros bytes (não confia na extensão nem no navegador). */
function tipoDaImagem(conteudo: Buffer): { mime: string; ext: string } | null {
  if (conteudo.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { mime: 'image/jpeg', ext: 'jpg' };
  if (conteudo.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (conteudo.subarray(0, 4).toString('ascii') === 'RIFF' && conteudo.subarray(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

/** Valida as fotos recebidas; devolve as mensagens de erro (vazio = tudo certo). */
export function validarFotos(req: Request, res: Response): string[] {
  if (res.locals.erroUpload) return [res.locals.erroUpload as string];
  const fotos = (req.files as Express.Multer.File[] | undefined) ?? [];
  return fotos.some((f) => !tipoDaImagem(f.buffer)) ? ['Cada anexo deve ser uma imagem JPG, PNG ou WEBP.'] : [];
}

/** Grava as fotos em disco e registra no banco, dentro da transação de abertura do chamado. */
export async function salvarFotos(trx: Transaction, req: Request, chamadoId: number): Promise<void> {
  const fotos = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!fotos.length) return;

  const pasta = path.join(PASTA_ANEXOS, 'anexos', String(chamadoId));
  await mkdir(pasta, { recursive: true });

  for (const foto of fotos) {
    const tipo = tipoDaImagem(foto.buffer)!;
    const nomeArquivo = `${randomBytes(20).toString('hex')}.${tipo.ext}`;
    await writeFile(path.join(pasta, nomeArquivo), foto.buffer);

    const agora = new Date();
    await trx
      .insertInto('chamado_anexos')
      .values({
        chamado_id: chamadoId,
        user_id: req.user!.id,
        caminho: `anexos/${chamadoId}/${nomeArquivo}`,
        nome_original: foto.originalname.slice(0, 200),
        mime: tipo.mime,
        tamanho: foto.size,
        created_at: agora,
        updated_at: agora,
      })
      .execute();
  }
}

/** GET /anexos/:id — só para quem abriu o chamado ou para a TI. */
export async function exibirAnexo(req: Request, res: Response): Promise<void> {
  const id = String(req.params.anexo ?? '');
  const anexo = /^\d+$/.test(id)
    ? await db
        .selectFrom('chamado_anexos as a')
        .innerJoin('chamados as c', 'c.id', 'a.chamado_id')
        .select(['a.caminho', 'a.mime', 'a.nome_original', 'c.user_id as dono'])
        .where('a.id', '=', Number(id))
        .executeTakeFirst()
    : undefined;

  if (!anexo) {
    res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Anexo não encontrado.' });
    return;
  }

  if (req.user!.perfil !== 'ti' && anexo.dono !== req.user!.id) {
    res.status(403).render('erro', { titulo: 'Acesso negado', mensagem: 'Você não tem permissão para ver este anexo.' });
    return;
  }

  // Impede "../" no caminho salvo de sair da pasta de anexos
  const arquivo = path.resolve(PASTA_ANEXOS, anexo.caminho);
  if (!arquivo.startsWith(PASTA_ANEXOS + path.sep)) {
    res.status(404).end();
    return;
  }

  res.set({
    'Content-Type': anexo.mime,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=86400',
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(anexo.nome_original)}`,
  });
  res.sendFile(arquivo, (erro) => {
    if (erro && !res.headersSent) res.status(404).render('erro', { titulo: 'Não encontrado', mensagem: 'Arquivo do anexo não encontrado.' });
  });
}

/** Tamanho legível: 2,3 MB, 840 KB. */
export function tamanhoLegivel(bytes: number): string {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
