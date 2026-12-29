
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 06: LIMPAR REGISTROS DE TESTE
--
-- Apaga as vistorias de teste e as manutenções que elas abriram,
-- para começar o uso real com o histórico zerado.
--
-- COMO USAR (2 vezes):
--   1ª vez: rode como está (v_confirmar = 'NAO').
--           NADA é apagado: o resultado mostra quantos registros
--           SERIAM apagados.
--   2ª vez: troque para v_confirmar = 'SIM' e rode de novo.
--           O resultado deve mostrar tudo com 0.
--
-- ATENÇÃO: o que for apagado não pode ser recuperado.
-- Equipe, equipamentos e contatos do WhatsApp NÃO são apagados.
--
-- FOTOS DE TESTE (script 07): o Supabase não deixa apagar
-- fotos por SQL. Apague pelo painel: Storage > vistorias-fotos
-- > pasta do condomínio > selecionar > Delete.
-- =========================================================

DO $$
DECLARE

    -- >>> PREENCHA AQUI <<<
    v_nome_condominio TEXT := 'Condominio de Testes';

    -- 'NAO' = só mostrar   |   'SIM' = apagar de verdade
    v_confirmar TEXT := 'NAO';

    -- TRUE = apaga também TODAS as manutenções abertas à mão
    -- em Manutenções (use só se todas forem de teste)
    v_apagar_todas_manutencoes BOOLEAN := FALSE;

    v_condominio UUID;

BEGIN

    SELECT id INTO v_condominio
    FROM public.condominios
    WHERE nome = v_nome_condominio;

    IF v_condominio IS NULL THEN
        RAISE EXCEPTION 'Condomínio "%" não encontrado.', v_nome_condominio;
    END IF;

    IF v_confirmar <> 'SIM' THEN
        RETURN;  -- modo de conferência: não apaga nada
    END IF;

    -- 1. Vistorias (primeiro, pois apontam para as manutenções)

    DELETE FROM public.vistorias
    WHERE condominio_id = v_condominio;

    -- 2. Manutenções abertas pelas vistorias
    --    (o histórico de cada uma é apagado junto)

    DELETE FROM public.chamados
    WHERE condominio_id = v_condominio
    AND (
        titulo LIKE 'Vistoria: irregularidade em %'
        OR v_apagar_todas_manutencoes
    );

END $$;

-- RESULTADO
-- Com 'NAO': quantidade que SERÁ apagada.
-- Com 'SIM': deve mostrar 0 nas linhas apagadas.
-- (Se mudou o nome do condomínio acima, mude também aqui.)

SELECT 'Vistorias' AS registro, count(*) AS quantidade
FROM public.vistorias AS v
JOIN public.condominios AS c ON c.id = v.condominio_id
WHERE c.nome = 'Condominio de Testes'

UNION ALL

SELECT 'Manutenções abertas por vistorias', count(*)
FROM public.chamados AS ch
JOIN public.condominios AS c ON c.id = ch.condominio_id
WHERE c.nome = 'Condominio de Testes'
AND ch.titulo LIKE 'Vistoria: irregularidade em %'

UNION ALL

SELECT 'Manutenções abertas à mão (só apagadas com TRUE)', count(*)
FROM public.chamados AS ch
JOIN public.condominios AS c ON c.id = ch.condominio_id
WHERE c.nome = 'Condominio de Testes'
AND ch.titulo NOT LIKE 'Vistoria: irregularidade em %';
