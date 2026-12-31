
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 19: A ENCARREGADA (PERFIL LIMPEZA) USA SÓ O MÓDULO LIMPEZA
--
-- Executar no SQL Editor do Supabase DEPOIS de 13 e 17.
-- Pode ser executado mais de uma vez.
--
-- O menu já esconde os outros módulos. Este script aplica a mesma
-- regra no banco. Muda SÓ o perfil limpeza: administrador, zelador
-- e administracao continuam exatamente com os mesmos acessos.
-- Nenhum registro é alterado.
--
-- O perfil limpeza DEIXA de:
--   1. ver equipamentos/áreas das manutenções
--   2. ver manutenções        3. abrir manutenções
--   4. ver o histórico das manutenções
--   5. ver vistorias          6. ver fotos das vistorias
--   7. ver e 8. enviar fotos das manutenções
--   9. ver e 10. enviar vídeos das manutenções
--  11. ver os contatos de WhatsApp, menos o da supervisora
--  12. consultar a lista de nomes da equipe
--
-- O nome da encarregada continua na lista de colaboradores que
-- administrador, zelador e administracao veem nas manutenções.
--
-- Se alguma regra não existir com o nome esperado, o script para
-- com erro e nada é alterado.
-- =========================================================

BEGIN;

-- 1. Equipamentos / áreas

ALTER POLICY "Visualizar equipamentos" ON public.equipamentos
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
);

-- 2 e 3. Manutenções

ALTER POLICY "Visualizar chamados" ON public.chamados
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
);

ALTER POLICY "Abrir chamados" ON public.chamados
WITH CHECK (
    public.tem_perfil(condominio_id, ARRAY['administrador', 'zelador'])
);

-- 4. Histórico das manutenções

ALTER POLICY "Visualizar historico" ON public.chamado_atualizacoes
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
);

-- 5 e 6. Vistorias

ALTER POLICY "Visualizar vistorias" ON public.vistorias
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
);

ALTER POLICY "Ver fotos de vistorias" ON storage.objects
USING (
    bucket_id = 'vistorias-fotos'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
);

-- 7 e 8. Fotos das manutenções

ALTER POLICY "Ver fotos de manutencoes" ON storage.objects
USING (
    bucket_id = 'manutencoes-fotos'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
);

ALTER POLICY "Enviar fotos de manutencoes" ON storage.objects
WITH CHECK (
    bucket_id = 'manutencoes-fotos'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[1-6](-original)?\.jpg$'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador'
    ])
);

-- 9 e 10. Vídeos das manutenções

ALTER POLICY "Ver videos de manutencoes" ON storage.objects
USING (
    bucket_id = 'manutencoes-videos'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
);

ALTER POLICY "Enviar videos de manutencoes" ON storage.objects
WITH CHECK (
    bucket_id = 'manutencoes-videos'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/video\.(mp4|webm|mov)$'
    AND public.tem_perfil(public.condominio_da_foto(name), ARRAY[
        'administrador', 'zelador'
    ])
);

-- 11. Contatos: a encarregada vê só o da supervisora

ALTER POLICY "Visualizar contatos" ON public.contatos_whatsapp
USING (
    public.tem_perfil(condominio_id, ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
    OR (
        funcao = 'supervisora_limpeza'
        AND public.tem_perfil(condominio_id, ARRAY['limpeza'])
    )
);

-- 12. Nomes da equipe: igual ao script 12, sem a consulta pela
-- encarregada

CREATE OR REPLACE FUNCTION public.listar_equipe(p_condominio UUID)
RETURNS TABLE (nome TEXT, perfil TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT m.nome, m.perfil
    FROM public.membros AS m
    WHERE m.condominio_id = p_condominio
    AND m.ativo = TRUE
    AND m.perfil IN ('administrador', 'zelador', 'limpeza')
    AND public.tem_perfil(p_condominio, ARRAY[
        'administrador', 'zelador', 'administracao'
    ])
    ORDER BY m.nome;
$$;

REVOKE ALL ON FUNCTION public.listar_equipe(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.listar_equipe(UUID) TO authenticated;

COMMIT;

-- CONFERIR (examina TODAS as regras do banco). Esperado:
--   acessos da limpeza fora do modulo = 0 (ou 1, se existir a tabela
--     antiga "manutencoes": o script 20 resolve)
--   regras alteradas = 11
--   regras com administrador e zelador = 11
--   tabelas sem protecao = 0

WITH regras AS (
    SELECT schemaname, tablename, policyname,
        COALESCE(qual, '') || ' ' || COALESCE(with_check, '') AS condicao
    FROM pg_policies
    WHERE schemaname IN ('public', 'storage')
),
alteradas AS (
    SELECT * FROM regras
    WHERE policyname IN (
        'Visualizar equipamentos', 'Visualizar chamados', 'Abrir chamados',
        'Visualizar historico', 'Visualizar vistorias', 'Ver fotos de vistorias',
        'Ver fotos de manutencoes', 'Enviar fotos de manutencoes',
        'Ver videos de manutencoes', 'Enviar videos de manutencoes',
        'Visualizar contatos'
    )
)
SELECT 'acessos da limpeza fora do modulo' AS item, count(*)::TEXT AS resultado
FROM regras
WHERE condicao LIKE '%''limpeza''%'
AND tablename NOT LIKE 'limpeza%'
AND tablename <> 'limpezas'
AND policyname NOT IN (
    'Ver fotos de limpeza', 'Enviar fotos de limpeza', 'Visualizar contatos'
)
UNION ALL
SELECT 'regras alteradas', count(*)::TEXT
FROM alteradas
WHERE condicao NOT LIKE '%''limpeza''%' OR policyname = 'Visualizar contatos'
UNION ALL
SELECT 'regras com administrador e zelador', count(*)::TEXT
FROM alteradas
WHERE condicao LIKE '%''administrador''%' AND condicao LIKE '%''zelador''%'
UNION ALL
SELECT 'tabelas sem protecao', count(*)::TEXT
FROM pg_class AS c
WHERE c.relnamespace = 'public'::regnamespace
AND c.relkind = 'r'
AND NOT c.relrowsecurity;
