
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 21: APAGAR REGISTROS DE TESTE DA LIMPEZA
--
-- Para começar o uso real sem os testes no histórico.
--
-- COMO USAR (2 vezes):
--   1ª vez: rode como está (v_confirmar = 'NAO').
--           NADA é apagado: confira a tabela do resultado.
--   2ª vez: troque para v_confirmar = 'SIM' e rode de novo.
--
-- ATENÇÃO: o que for apagado não pode ser recuperado.
--
-- NÃO são apagados: materiais, ambientes, número da supervisora,
-- manutenções, vistorias, locações e equipe.
--
-- A numeração dos pedidos continua do maior que sobrar. Para o
-- próximo ser o nº 1, não pode restar nenhum pedido ('TUDO').
--
-- FOTOS: ficam guardadas na pasta privada, sem aparecer em lugar
-- nenhum do sistema. A pasta é a mesma dos equipamentos: não apague
-- a pasta inteira pelo painel se houver equipamento com foto.
-- =========================================================

DO $$
DECLARE

    -- >>> PREENCHA AQUI <<<
    v_nome_condominio TEXT := 'Condominio de Testes';

    -- 'NAO' = só mostrar   |   'SIM' = apagar de verdade
    v_confirmar TEXT := 'NAO';

    -- 'TESTE' = só limpezas e pedidos com a palavra "teste" nas
    --           observações
    -- 'TUDO'  = todas as limpezas e todos os pedidos
    v_quais TEXT := 'TESTE';

    -- TRUE = apaga também os equipamentos (mesma escolha acima)
    v_equipamentos BOOLEAN := FALSE;

    v_condominio UUID;

BEGIN

    SELECT id INTO v_condominio
    FROM public.condominios
    WHERE nome = v_nome_condominio;

    IF v_condominio IS NULL THEN
        RAISE EXCEPTION 'Condomínio "%" não encontrado.', v_nome_condominio;
    END IF;

    IF v_quais NOT IN ('TESTE', 'TUDO') THEN
        RAISE EXCEPTION 'v_quais deve ser TESTE ou TUDO.';
    END IF;

    IF v_confirmar <> 'SIM' THEN
        RETURN;  -- modo de conferência: não apaga nada
    END IF;

    -- As marcas de "vista" são apagadas junto com cada limpeza
    DELETE FROM public.limpezas
    WHERE condominio_id = v_condominio
    AND (v_quais = 'TUDO' OR observacoes ILIKE '%teste%');

    DELETE FROM public.limpeza_solicitacoes
    WHERE condominio_id = v_condominio
    AND (v_quais = 'TUDO' OR observacoes ILIKE '%teste%');

    IF v_equipamentos THEN
        DELETE FROM public.limpeza_equipamentos
        WHERE condominio_id = v_condominio
        AND (v_quais = 'TUDO' OR observacoes ILIKE '%teste%');
    END IF;

END $$;

-- RESULTADO: o que existe agora em cada condomínio
--   com_teste = apagados com 'TESTE'  |  total = apagados com 'TUDO'

SELECT c.nome AS condominio, t.registro,
    count(*) FILTER (WHERE r.observacoes ILIKE '%teste%') AS com_teste,
    count(r.condominio_id) AS total
FROM public.condominios AS c
CROSS JOIN (VALUES ('Limpezas'), ('Pedidos de materiais'), ('Equipamentos'))
    AS t (registro)
LEFT JOIN (
    SELECT condominio_id, 'Limpezas' AS registro, observacoes
    FROM public.limpezas
    UNION ALL
    SELECT condominio_id, 'Pedidos de materiais', observacoes
    FROM public.limpeza_solicitacoes
    UNION ALL
    SELECT condominio_id, 'Equipamentos', observacoes
    FROM public.limpeza_equipamentos
) AS r ON r.condominio_id = c.id AND r.registro = t.registro
GROUP BY c.nome, t.registro
ORDER BY c.nome, t.registro;
