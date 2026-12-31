
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 11: EQUIPAMENTOS E ÁREAS DO CONDOMÍNIO (Manutenções)
--
-- Executar no SQL Editor do Supabase DEPOIS de 02_chamados.sql.
-- Pode ser executado mais de uma vez sem duplicar nada.
--
-- Só ACRESCENTA:
--   - 2 campos na tabela de equipamentos: grupo (categoria do
--     seletor em Manutenções) e ordem (posição na lista);
--   - as garagens, áreas técnicas e áreas externas.
-- Os elevadores que já existem só recebem o grupo e a ordem.
-- Nenhuma manutenção, equipamento ou permissão é apagado ou
-- alterado (as políticas de segurança continuam as mesmas).
-- =========================================================

BEGIN;

-- 1. CAMPOS NOVOS

ALTER TABLE public.equipamentos
    ADD COLUMN IF NOT EXISTS grupo TEXT
        CHECK (grupo IN (
            'elevadores', 'garagens', 'areas_tecnicas',
            'portaria_externa', 'outros'
        )),
    ADD COLUMN IF NOT EXISTS ordem SMALLINT NOT NULL DEFAULT 100;

-- 2. EQUIPAMENTOS E ÁREAS (em cada condomínio ativo)
-- Já cadastrado com o mesmo nome: só ajusta grupo e ordem

INSERT INTO public.equipamentos (condominio_id, nome, categoria, grupo, ordem)
SELECT c.id, e.nome, e.categoria, e.grupo, e.ordem
FROM public.condominios AS c
CROSS JOIN (
    VALUES
        ('Elevador de Carga',                'elevadores', 'elevadores',       1),
        ('Elevador Social 1',                'elevadores', 'elevadores',       2),
        ('Elevador Social 2',                'elevadores', 'elevadores',       3),
        ('Elevador Social 3',                'elevadores', 'elevadores',       4),
        ('Elevador Social 4',                'elevadores', 'elevadores',       5),

        ('Garagem G1',                       'civil',      'garagens',         1),
        ('Garagem Térreo',                   'civil',      'garagens',         2),
        ('Garagem Subsolo 1',                'civil',      'garagens',         3),
        ('Garagem Subsolo 2',                'civil',      'garagens',         4),

        ('Reservatório Superior',            'hidraulica', 'areas_tecnicas',   1),
        ('Barrilete dos Elevadores 1 e 2',   'hidraulica', 'areas_tecnicas',   2),
        ('Barrilete dos Elevadores 3 e 4',   'hidraulica', 'areas_tecnicas',   3),
        ('Barrilete do Elevador de Serviço', 'hidraulica', 'areas_tecnicas',   4),

        ('Portaria',                         'civil',      'portaria_externa', 1),
        ('Frente do prédio',                 'civil',      'portaria_externa', 2),
        ('Calçada',                          'civil',      'portaria_externa', 3)
) AS e (nome, categoria, grupo, ordem)
WHERE c.ativo = TRUE
ON CONFLICT (condominio_id, nome) DO UPDATE
SET grupo = EXCLUDED.grupo,
    ordem = EXCLUDED.ordem;

-- Outros elevadores já cadastrados (nome diferente): grupo Elevadores
UPDATE public.equipamentos
SET grupo = 'elevadores'
WHERE grupo IS NULL
AND categoria = 'elevadores';

COMMIT;

-- CONFERIR: lista de equipamentos e áreas por grupo
-- (deve mostrar 16 linhas com grupo; linhas com grupo vazio
--  aparecem no seletor em "Outros")

SELECT grupo, ordem, nome, categoria, ativo
FROM public.equipamentos
ORDER BY grupo NULLS LAST, ordem, nome;
