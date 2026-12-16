// Ordena a tabela do painel ao clicar no cabeçalho da coluna.
// Cada <tr> traz os valores em data-* (ex.: data-urgencia="3"); cada cabeçalho tem
// <button data-coluna="urgencia" data-tipo="numero" data-primeira="desc">.
// A ordem escolhida fica no endereço (?coluna=urgencia&direcao=desc), assim continua
// valendo quando a página recarrega depois de mudar o status ou o responsável.
(function () {
    const tabela = document.querySelector('table[data-ordenavel]');
    if (!tabela) return;

    const corpo = tabela.tBodies[0];
    const botoes = [...tabela.querySelectorAll('th button[data-coluna]')];
    const linhas = [...corpo.rows].filter((linha) => linha.dataset.protocolo !== undefined);
    linhas.forEach((linha, i) => { linha.dataset.posicao = i; }); // desempate: ordem original

    const texto = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

    function ordenar(coluna, direcao) {
        const botao = botoes.find((b) => b.dataset.coluna === coluna);
        if (!botao || !['asc', 'desc'].includes(direcao)) return;

        const numerico = botao.dataset.tipo === 'numero';
        const sinal = direcao === 'asc' ? 1 : -1;

        linhas.sort((a, b) => {
            const va = a.dataset[coluna] ?? '';
            const vb = b.dataset[coluna] ?? '';

            // Sem valor (ex.: sem responsável) vai sempre para o fim
            if (va === '' || vb === '') {
                if (va !== vb) return va === '' ? 1 : -1;
            } else {
                const r = numerico ? Number(va) - Number(vb) : texto.compare(va, vb);
                if (r !== 0) return r * sinal;
            }
            return a.dataset.posicao - b.dataset.posicao;
        });
        corpo.append(...linhas);

        botoes.forEach((b) => {
            const th = b.closest('th');
            if (b === botao) th.setAttribute('aria-sort', direcao === 'asc' ? 'ascending' : 'descending');
            else th.removeAttribute('aria-sort');
        });

        const url = new URL(location.href);
        url.searchParams.set('coluna', coluna);
        url.searchParams.set('direcao', direcao);
        history.replaceState(null, '', url);
    }

    botoes.forEach((botao) => {
        botao.addEventListener('click', () => {
            const atual = botao.closest('th').getAttribute('aria-sort');
            // 1º clique: a direção mais útil da coluna (ex.: urgência alta primeiro); depois alterna
            const direcao = atual === 'ascending' ? 'desc' : atual === 'descending' ? 'asc' : botao.dataset.primeira;
            ordenar(botao.dataset.coluna, direcao);
        });
    });

    const params = new URLSearchParams(location.search);
    if (params.has('coluna')) ordenar(params.get('coluna'), params.get('direcao'));
})();
