# Portal de Chamados — versão TypeScript

Mesma aplicação do projeto Laravel (`../portal-chamados`), reescrita em TypeScript.
Usa **o mesmo banco MySQL**: as tabelas criadas pelas migrations do Laravel, os usuários e as senhas continuam valendo.

## Rodando

```powershell
copy .env.example .env   # ajuste DB_* e SESSION_SECRET
npm install
npm run dev              # http://localhost:3000
```

`npm run build` + `npm start` para produção.

## De onde veio cada coisa

| Laravel | TypeScript |
|---|---|
| `routes/web.php`, `bootstrap/app.php` | `src/server.ts` |
| `routes/auth.php`, `Auth/*Controller` (login, cadastro, logout) | `src/routes/auth.ts` |
| `ChamadoController` | `src/routes/chamados.ts` |
| `PainelController` | `src/routes/painel.ts` |
| `registrarStatus` / `registrarAtribuicao`, relações dos Models | `src/chamados.ts` |
| Models + `config/database.php` (Eloquent) | `src/db.ts` (Kysely, tipado) |
| `$request->validate([...])` | `src/validacao.ts` (Zod) |
| Middlewares `auth`, `guest`, `PerfilMiddleware` | `src/http/auth.ts` |
| Flash, `$errors`, `old()`, `@csrf`, `@method` | `src/http/sessao.ts` |
| Blade (`resources/views`) | EJS (`views/`) |
| `public/css/portal.css` | `public/css/portal.css` (igual) |

## O que ficou de fora

Partes do Breeze que o portal não usava na navegação: editar perfil, recuperar senha,
verificação de e-mail e limite de tentativas de login.

A sessão usa o armazenamento em memória do `express-session` (perde as sessões ao reiniciar).
Em produção, troque por um store persistente, como `express-mysql-session`.
