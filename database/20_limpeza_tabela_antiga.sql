
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 20: TABELA ANTIGA "manutencoes" SEM ACESSO DA LIMPEZA
--
-- Executar no SQL Editor do Supabase DEPOIS do 19.
-- Pode ser executado mais de uma vez.
--
-- Completa o script 19. A tabela antiga não é usada pelo aplicativo
-- (as manutenções ficam em "chamados"), mas a regra de consulta
-- dela, criada antes destes scripts, ainda aceitava a encarregada.
--
-- Muda SÓ isso: os outros perfis da regra continuam iguais e
-- nenhum registro é alterado ou apagado. Se a tabela ou a regra não
-- existir, nada acontece.
-- =========================================================

BEGIN;

DO $$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
        AND tablename = 'manutencoes'
        AND policyname = 'Visualizar manutencoes autorizadas'
    ) THEN

        ALTER POLICY "Visualizar manutencoes autorizadas" ON public.manutencoes
        USING (
            EXISTS (
                SELECT 1
                FROM public.membros AS m
                JOIN public.condominios AS c ON c.id = m.condominio_id
                WHERE m.user_id = (SELECT auth.uid())
                AND m.condominio_id = manutencoes.condominio_id
                AND m.ativo = TRUE
                AND c.ativo = TRUE
                AND m.perfil = ANY (ARRAY['administrador', 'sindico', 'zelador'])
            )
        );

    END IF;
END;
$$;

COMMIT;

-- CONFERIR (examina TODAS as regras do banco). Esperado:
--   acessos da limpeza fora do modulo = 0
--   regra antiga com administrador e zelador = 1

WITH regras AS (
    SELECT tablename, policyname,
        COALESCE(qual, '') || ' ' || COALESCE(with_check, '') AS condicao
    FROM pg_policies
    WHERE schemaname IN ('public', 'storage')
)
SELECT 'acessos da limpeza fora do modulo' AS item, count(*)::TEXT AS resultado
FROM regras
WHERE condicao LIKE '%''limpeza''%'
AND tablename NOT LIKE 'limpeza%'
AND policyname NOT IN (
    'Ver fotos de limpeza', 'Enviar fotos de limpeza', 'Visualizar contatos'
)
UNION ALL
SELECT 'regra antiga com administrador e zelador', count(*)::TEXT
FROM regras
WHERE policyname = 'Visualizar manutencoes autorizadas'
AND condicao LIKE '%''administrador''%'
AND condicao LIKE '%''zelador''%';
