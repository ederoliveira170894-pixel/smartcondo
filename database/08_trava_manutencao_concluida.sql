
-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 08: TRAVA DE MANUTENÇÃO CONCLUÍDA
--
-- Executar no SQL Editor do Supabase DEPOIS de 02_chamados.sql.
-- Pode ser executado mais de uma vez sem duplicar nada.
-- Não altera nem apaga nenhum registro existente.
--
-- Depois que a manutenção é CONCLUÍDA:
--   - ninguém edita título, local, equipamento, categoria,
--     prioridade, empresa ou descrição;
--   - ninguém muda o status, EXCETO o administrador, que pode
--     REABRIR (o motivo fica registrado no histórico);
--   - comentários continuam liberados (administrador, zelador
--     e administração), como antes.
--
-- Reaberta, a manutenção volta a ser editável normalmente.
--
-- Pelo SQL Editor do Supabase (sem login do aplicativo) a
-- trava não se aplica: serve para correções feitas por você.
-- =========================================================

BEGIN;

-- =========================================================
-- 1. TRAVA DE EDIÇÃO DOS DADOS DO CHAMADO
-- =========================================================

CREATE OR REPLACE FUNCTION public.chamados_trava_concluida()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    -- SQL Editor / manutenção do sistema (sem usuário logado)
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    IF OLD.status = 'concluida' AND (
        NEW.titulo IS DISTINCT FROM OLD.titulo
        OR NEW.local IS DISTINCT FROM OLD.local
        OR NEW.equipamento_id IS DISTINCT FROM OLD.equipamento_id
        OR NEW.categoria IS DISTINCT FROM OLD.categoria
        OR NEW.prioridade IS DISTINCT FROM OLD.prioridade
        OR NEW.empresa IS DISTINCT FROM OLD.empresa
        OR NEW.descricao IS DISTINCT FROM OLD.descricao
    ) THEN
        RAISE EXCEPTION 'MANUTENCAO_CONCLUIDA: manutenção concluída não pode ser editada'
            USING ERRCODE = 'P0001',
                  HINT = 'O administrador pode reabrir a manutenção.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS chamados_trava_concluida ON public.chamados;

CREATE TRIGGER chamados_trava_concluida
BEFORE UPDATE ON public.chamados
FOR EACH ROW EXECUTE FUNCTION public.chamados_trava_concluida();

-- =========================================================
-- 2. TRAVA DE STATUS (REABRIR SÓ PELO ADMINISTRADOR)
-- O status só muda por um registro no histórico
-- (chamado_atualizacoes). Comentário sem status é sempre aceito.
-- =========================================================

CREATE OR REPLACE FUNCTION public.atualizacoes_trava_concluida()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_status TEXT;
BEGIN
    IF NEW.status_novo IS NULL OR auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT c.status INTO v_status
    FROM public.chamados AS c
    WHERE c.id = NEW.chamado_id
    AND c.condominio_id = NEW.condominio_id;

    IF v_status = 'concluida'
       AND NOT public.tem_perfil(NEW.condominio_id, ARRAY['administrador']) THEN
        RAISE EXCEPTION 'MANUTENCAO_CONCLUIDA: somente o administrador pode reabrir'
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.atualizacoes_trava_concluida() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS atualizacoes_trava_concluida ON public.chamado_atualizacoes;

CREATE TRIGGER atualizacoes_trava_concluida
BEFORE INSERT ON public.chamado_atualizacoes
FOR EACH ROW EXECUTE FUNCTION public.atualizacoes_trava_concluida();

COMMIT;

-- CONFERIR: deve mostrar as 2 travas ativas

SELECT tgname AS trava, tgrelid::regclass AS tabela
FROM pg_trigger
WHERE tgname IN ('chamados_trava_concluida', 'atualizacoes_trava_concluida')
ORDER BY tgname;
