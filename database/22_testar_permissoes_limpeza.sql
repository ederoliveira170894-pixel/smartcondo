-- =========================================================
-- SMARTCONDO - VERSÁTIL SISTEMAS
-- 22: TESTAR AS PERMISSÕES DE CADA PERFIL (LIMPEZA)
--
-- Executar no SQL Editor do Supabase DEPOIS dos scripts 14 a 20.
-- Não precisa preencher nada. Pode ser executado de novo.
--
-- NÃO DEIXA NADA GRAVADO: o teste cria registros de exemplo,
-- tenta cada ação como se fosse cada perfil e desfaz tudo no
-- final, inclusive a troca temporária do perfil.
-- Ninguém que esteja usando o sistema vê esses registros.
--
-- O editor avisa que o script tem UPDATE e DELETE: são as
-- tentativas que o banco precisa recusar.
--
-- RESULTADO ESPERADO: coluna "diferentes" igual a 0 em todas
-- as linhas.
-- =========================================================

DO $teste$
DECLARE
    v_dono TEXT := current_user;
    v_membro UUID;
    v_usuario UUID;
    v_cond UUID;
    v_outro UUID := gen_random_uuid();
    v_reg UUID := gen_random_uuid();
    v_limpeza UUID;
    v_chamado UUID;
    v_material UUID;
    v_pedido UUID;
    v_equip UUID;
    v_perfil TEXT;
    v_caso RECORD;
    v_sql TEXT;
    v_linhas BIGINT;
    v_obtido TEXT;
    v_esperado TEXT;
    v_total INTEGER;
    v_diferentes INTEGER;
    v_detalhes TEXT;
    v_resultado JSONB := '[]'::JSONB;
BEGIN

    PERFORM set_config('smartcondo.teste_limpeza', '[]', FALSE);

    -- Usa o vínculo do administrador que já existe

    SELECT m.id, m.user_id, m.condominio_id
    INTO v_membro, v_usuario, v_cond
    FROM public.membros AS m
    JOIN public.condominios AS c ON c.id = m.condominio_id
    WHERE m.perfil = 'administrador' AND m.ativo AND c.ativo
    ORDER BY m.criado_em
    LIMIT 1;

    IF v_membro IS NULL THEN
        RAISE EXCEPTION 'Nenhum administrador ativo encontrado.';
    END IF;

    -- Tudo daqui até "SC002" é desfeito no final

    BEGIN

        PERFORM set_config('request.jwt.claims', jsonb_build_object(
            'sub', v_usuario, 'role', 'authenticated')::TEXT, TRUE);
        PERFORM set_config('request.jwt.claim.sub', v_usuario::TEXT, TRUE);

        -- =================================================
        -- 1. REGISTROS DE EXEMPLO
        -- =================================================

        INSERT INTO public.condominios (id, nome)
        VALUES (v_outro, 'Outro condomínio (teste)');

        INSERT INTO public.limpeza_ambientes (condominio_id, pavimento_id,
            pavimento_nome, ambiente_id, ambiente_nome)
        SELECT c, 'teste-22', 'Teste', 'teste-22', 'Teste'
        FROM unnest(ARRAY[v_cond, v_outro]) AS c;

        INSERT INTO public.limpezas (condominio_id, id_local, pavimento_id,
            ambiente_id, fotos)
        SELECT c, i, 'teste-22', 'teste-22',
            ARRAY(SELECT c || '/' || i || '/' || n || '.jpg'
                  FROM generate_series(1, 4) AS n)
        FROM (VALUES (v_cond, v_reg), (v_outro, v_outro)) AS t (c, i);

        SELECT id INTO v_limpeza FROM public.limpezas WHERE id_local = v_reg;

        INSERT INTO public.limpeza_materiais (condominio_id, categoria, nome)
        VALUES (v_outro, 'produtos', 'Teste 22');

        INSERT INTO public.limpeza_materiais (condominio_id, categoria, nome)
        VALUES (v_cond, 'produtos', 'Teste 22')
        RETURNING id INTO v_material;

        INSERT INTO public.limpeza_equipamentos (condominio_id, nome, status,
            verificado_em)
        VALUES (v_outro, 'Teste 22', 'bom', current_date);

        INSERT INTO public.limpeza_equipamentos (condominio_id, nome, status,
            verificado_em)
        VALUES (v_cond, 'Teste 22', 'bom', current_date)
        RETURNING id INTO v_equip;

        INSERT INTO public.contatos_whatsapp (condominio_id, nome, funcao, telefone)
        VALUES (v_cond, 'Teste 22', 'supervisora_limpeza', '5511900000000'),
               (v_cond, 'Teste 22', 'administracao', '5511900000000');

        INSERT INTO public.equipamentos (condominio_id, nome, categoria)
        VALUES (v_cond, 'Teste 22', 'outros');

        INSERT INTO public.chamados (condominio_id, titulo, local, categoria,
            descricao)
        VALUES (v_cond, 'Teste 22', 'Teste', 'outros', 'Teste')
        RETURNING id INTO v_chamado;

        INSERT INTO public.vistorias (condominio_id, id_local, andar_id,
            andar_nome, ambiente_id, ambiente_nome, itens)
        VALUES (v_cond, v_reg, 'teste', 'Teste', 'teste', 'Teste',
            '[{"item":"Teste","status":"ok"}]');

        INSERT INTO public.locacoes (condominio_id, id_local, espaco,
            morador_nome, unidade, telefone, reserva_inicio, reserva_fim)
        VALUES (v_cond, v_reg, 'gourmet', 'Teste', '1', '11900000000',
            -- Às 10h00: dentro do horário permitido (script 24)
            (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo')
                + INTERVAL '50 years 10 hours') AT TIME ZONE 'America/Sao_Paulo',
            (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo')
                + INTERVAL '50 years 14 hours') AT TIME ZONE 'America/Sao_Paulo');

        SET LOCAL ROLE authenticated;

        SELECT s.id INTO v_pedido
        FROM public.registrar_solicitacao_limpeza(v_cond, v_reg,
            jsonb_build_array(jsonb_build_object(
                'material_id', v_material, 'quantidade', 1))) AS s;

        INSERT INTO storage.objects (bucket_id, name)
        VALUES ('limpeza-fotos', v_cond || '/' || v_reg || '/1.jpg'),
               ('manutencoes-fotos', v_cond || '/' || v_reg || '/1.jpg'),
               ('vistorias-fotos', v_cond || '/' || v_reg || '/teste.jpg');

        EXECUTE format('SET LOCAL ROLE %I', v_dono);

        -- =================================================
        -- 2. CADA PERFIL TENTA CADA AÇÃO
        -- =================================================

        FOREACH v_perfil IN ARRAY ARRAY['administrador', 'limpeza',
            'administracao', 'zelador', 'terceirizado',
            'sem vinculo', 'sem login']
        LOOP

            v_total := 0;
            v_diferentes := 0;
            v_detalhes := NULL;

            UPDATE public.membros
            SET perfil = CASE WHEN v_perfil LIKE 'sem %'
                    THEN 'administrador' ELSE v_perfil END,
                ativo = v_perfil <> 'sem vinculo'
            WHERE id = v_membro;

            FOR v_caso IN
                SELECT * FROM (VALUES

                -- a = administrador, l = limpeza,
                -- d = administracao, z = zelador

                ('ver ambientes', 'aldz',
                 'SELECT 1 FROM public.limpeza_ambientes WHERE condominio_id = :cond'),
                ('cadastrar ambiente', 'a',
                 'INSERT INTO public.limpeza_ambientes (condominio_id, pavimento_id, pavimento_nome, ambiente_id, ambiente_nome) VALUES (:cond, ''teste-22'', ''T'', ''novo'', ''T'')'),
                ('editar ambiente', 'a',
                 'UPDATE public.limpeza_ambientes SET ativo = FALSE WHERE condominio_id = :cond AND pavimento_id = ''teste-22'''),
                ('apagar ambiente', '',
                 'DELETE FROM public.limpeza_ambientes WHERE condominio_id = :cond AND pavimento_id = ''teste-22'''),

                ('ver limpezas', 'aldz',
                 'SELECT 1 FROM public.limpezas WHERE id = :limpeza'),
                ('registrar limpeza', 'al',
                 'INSERT INTO public.limpezas (condominio_id, id_local, pavimento_id, ambiente_id, fotos) SELECT :cond, :novo, ''teste-22'', ''teste-22'', ARRAY(SELECT :cond || ''/'' || :novo || ''/'' || n || ''.jpg'' FROM generate_series(1, 4) AS n)'),
                ('alterar limpeza registrada', '',
                 'UPDATE public.limpezas SET observacoes = ''x'' WHERE id = :limpeza'),
                ('apagar limpeza registrada', '',
                 'DELETE FROM public.limpezas WHERE id = :limpeza'),

                ('receber avisos', 'ad',
                 'SELECT 1 FROM public.limpezas_nao_vistas(:cond) WHERE id = :limpeza'),
                ('marcar aviso como visto', 'ad',
                 'INSERT INTO public.limpeza_visualizacoes (limpeza_id) VALUES (:limpeza)'),

                ('ver materiais', 'ald',
                 'SELECT 1 FROM public.limpeza_materiais WHERE id = :material'),
                ('cadastrar material', 'al',
                 'INSERT INTO public.limpeza_materiais (condominio_id, categoria, nome) VALUES (:cond, ''produtos'', ''Teste 22 novo'')'),
                ('editar material', 'al',
                 'UPDATE public.limpeza_materiais SET ativo = FALSE WHERE id = :material'),
                ('apagar material', '',
                 'DELETE FROM public.limpeza_materiais WHERE id = :material'),

                ('ver pedidos', 'aldz',
                 'SELECT 1 FROM public.limpeza_solicitacoes WHERE id = :pedido'),
                ('fazer pedido', 'al',
                 'SELECT * FROM public.registrar_solicitacao_limpeza(:cond, :novo, jsonb_build_array(jsonb_build_object(''material_id'', :material, ''quantidade'', 2)))'),
                ('confirmar envio do pedido', 'al',
                 'SELECT * FROM public.confirmar_solicitacao_limpeza(:pedido, ''envio'')'),
                ('confirmar recebimento do pedido', 'al',
                 'SELECT * FROM public.confirmar_solicitacao_limpeza(:pedido, ''recebimento'')'),
                ('alterar pedido registrado', '',
                 'UPDATE public.limpeza_solicitacoes SET observacoes = ''x'' WHERE id = :pedido'),
                ('apagar pedido registrado', '',
                 'DELETE FROM public.limpeza_solicitacoes WHERE id = :pedido'),

                ('ver equipamentos de limpeza', 'aldz',
                 'SELECT 1 FROM public.limpeza_equipamentos WHERE id = :equip'),
                ('cadastrar equipamento de limpeza', 'al',
                 'INSERT INTO public.limpeza_equipamentos (condominio_id, nome, status, verificado_em) VALUES (:cond, ''Teste 22 novo'', ''bom'', current_date)'),
                ('editar equipamento de limpeza', 'al',
                 'UPDATE public.limpeza_equipamentos SET status = ''danificado'' WHERE id = :equip'),
                ('apagar equipamento de limpeza', '',
                 'DELETE FROM public.limpeza_equipamentos WHERE id = :equip'),

                ('ver fotos de limpeza', 'aldz',
                 'SELECT 1 FROM storage.objects WHERE bucket_id = ''limpeza-fotos'' AND name = :cond || ''/'' || :reg || ''/1.jpg'''),
                ('enviar foto de limpeza', 'al',
                 'INSERT INTO storage.objects (bucket_id, name) VALUES (''limpeza-fotos'', :cond || ''/'' || :novo || ''/1.jpg'')'),
                ('enviar arquivo com nome invalido', '',
                 'INSERT INTO storage.objects (bucket_id, name) VALUES (''limpeza-fotos'', :cond || ''/'' || :novo || ''/9.exe'')'),
                ('trocar foto de limpeza', '',
                 'UPDATE storage.objects SET name = :cond || ''/'' || :reg || ''/2.jpg'' WHERE bucket_id = ''limpeza-fotos'' AND name = :cond || ''/'' || :reg || ''/1.jpg'''),

                ('ver contato da supervisora', 'aldz',
                 'SELECT 1 FROM public.contatos_whatsapp WHERE condominio_id = :cond AND nome = ''Teste 22'' AND funcao = ''supervisora_limpeza'''),
                ('ver contato da administracao', 'adz',
                 'SELECT 1 FROM public.contatos_whatsapp WHERE condominio_id = :cond AND nome = ''Teste 22'' AND funcao = ''administracao'''),
                ('editar contatos', 'a',
                 'UPDATE public.contatos_whatsapp SET ativo = FALSE WHERE condominio_id = :cond AND nome = ''Teste 22'''),

                -- Fora do módulo: a limpeza não entra

                ('ver manutencoes', 'adz',
                 'SELECT 1 FROM public.chamados WHERE id = :chamado'),
                ('abrir manutencao', 'az',
                 'INSERT INTO public.chamados (condominio_id, titulo, local, categoria, descricao) VALUES (:cond, ''T'', ''T'', ''outros'', ''T'')'),
                ('ver historico de manutencoes', 'adz',
                 'SELECT 1 FROM public.chamado_atualizacoes WHERE chamado_id = :chamado'),
                ('ver equipamentos do predio', 'adz',
                 'SELECT 1 FROM public.equipamentos WHERE condominio_id = :cond AND nome = ''Teste 22'''),
                ('ver vistorias', 'adz',
                 'SELECT 1 FROM public.vistorias WHERE id_local = :reg'),
                ('registrar vistoria', 'az',
                 'INSERT INTO public.vistorias (condominio_id, id_local, andar_id, andar_nome, ambiente_id, ambiente_nome, itens) VALUES (:cond, :novo, ''t'', ''T'', ''t'', ''T'', ''[{"item":"T","status":"ok"}]'')'),
                ('ver locacoes', 'adz',
                 'SELECT 1 FROM public.locacoes WHERE id_local = :reg'),
                ('ver fotos de manutencoes', 'adz',
                 'SELECT 1 FROM storage.objects WHERE bucket_id = ''manutencoes-fotos'' AND name = :cond || ''/'' || :reg || ''/1.jpg'''),
                ('ver fotos de vistorias', 'adz',
                 'SELECT 1 FROM storage.objects WHERE bucket_id = ''vistorias-fotos'' AND name = :cond || ''/'' || :reg || ''/teste.jpg'''),
                ('listar equipe', 'adz',
                 'SELECT 1 FROM public.listar_equipe(:cond)'),
                ('mudar o proprio perfil', '',
                 'UPDATE public.membros SET perfil = ''administrador'' WHERE user_id = auth.uid()'),

                -- Outro condomínio: ninguém entra

                ('ver limpezas de outro condominio', '',
                 'SELECT 1 FROM public.limpezas WHERE condominio_id = :outro'),
                ('ver ambientes de outro condominio', '',
                 'SELECT 1 FROM public.limpeza_ambientes WHERE condominio_id = :outro'),
                ('ver materiais de outro condominio', '',
                 'SELECT 1 FROM public.limpeza_materiais WHERE condominio_id = :outro'),
                ('ver equipamentos de outro condominio', '',
                 'SELECT 1 FROM public.limpeza_equipamentos WHERE condominio_id = :outro'),
                ('registrar limpeza em outro condominio', '',
                 'INSERT INTO public.limpezas (condominio_id, id_local, pavimento_id, ambiente_id, fotos) SELECT :outro, :novo, ''teste-22'', ''teste-22'', ARRAY(SELECT :outro || ''/'' || :novo || ''/'' || n || ''.jpg'' FROM generate_series(1, 4) AS n)'),
                ('fazer pedido em outro condominio', '',
                 'SELECT * FROM public.registrar_solicitacao_limpeza(:outro, :novo, ''[]'')'),
                ('enviar foto para outro condominio', '',
                 'INSERT INTO storage.objects (bucket_id, name) VALUES (''limpeza-fotos'', :outro || ''/'' || :novo || ''/1.jpg'')')

                ) AS c (acao, podem, comando)
            LOOP

                -- A lista da equipe não inclui a administração: com um
                -- vínculo só, ela viria vazia e não provaria nada
                CONTINUE WHEN v_caso.acao = 'listar equipe'
                    AND v_perfil = 'administracao';

                v_sql := v_caso.comando;
                v_sql := replace(v_sql, ':cond', quote_literal(v_cond));
                v_sql := replace(v_sql, ':outro', quote_literal(v_outro));
                v_sql := replace(v_sql, ':limpeza', quote_literal(v_limpeza));
                v_sql := replace(v_sql, ':material', quote_literal(v_material));
                v_sql := replace(v_sql, ':pedido', quote_literal(v_pedido));
                v_sql := replace(v_sql, ':equip', quote_literal(v_equip));
                v_sql := replace(v_sql, ':chamado', quote_literal(v_chamado));
                v_sql := replace(v_sql, ':reg', quote_literal(v_reg));
                v_sql := replace(v_sql, ':novo', quote_literal(gen_random_uuid()));

                v_esperado := CASE WHEN position(
                    CASE v_perfil
                        WHEN 'administrador' THEN 'a'
                        WHEN 'limpeza' THEN 'l'
                        WHEN 'administracao' THEN 'd'
                        WHEN 'zelador' THEN 'z'
                        ELSE '-'
                    END IN v_caso.podem) > 0
                    THEN 'permitido' ELSE 'recusado' END;

                -- Cada tentativa também é desfeita (SC001)

                BEGIN

                    IF v_perfil = 'sem login' THEN
                        PERFORM set_config('request.jwt.claims',
                            '{"role":"anon"}', TRUE);
                        PERFORM set_config('request.jwt.claim.sub', '', TRUE);
                        SET LOCAL ROLE anon;
                    ELSE
                        SET LOCAL ROLE authenticated;
                    END IF;

                    EXECUTE v_sql;
                    GET DIAGNOSTICS v_linhas = ROW_COUNT;

                    RAISE EXCEPTION 'desfazer' USING ERRCODE = 'SC001';

                EXCEPTION
                    WHEN SQLSTATE 'SC001' THEN
                        v_obtido := CASE WHEN v_linhas > 0
                            THEN 'permitido' ELSE 'recusado' END;
                    WHEN insufficient_privilege THEN
                        v_obtido := 'recusado';
                    WHEN OTHERS THEN
                        v_obtido := 'erro ' || SQLSTATE || ' ' || SQLERRM;
                END;

                v_total := v_total + 1;

                IF v_obtido <> v_esperado THEN
                    v_diferentes := v_diferentes + 1;
                    v_detalhes := concat_ws('; ', v_detalhes,
                        v_caso.acao || ': esperado ' || v_esperado ||
                        ', obtido ' || v_obtido);
                END IF;

            END LOOP;

            v_resultado := v_resultado || jsonb_build_object(
                'perfil', v_perfil,
                'testes', v_total,
                'diferentes', v_diferentes,
                'detalhes', COALESCE(v_detalhes, 'tudo certo'));

        END LOOP;

        RAISE EXCEPTION 'desfazer tudo' USING ERRCODE = 'SC002';

    EXCEPTION
        WHEN SQLSTATE 'SC002' THEN
            NULL;  -- Todos os registros de exemplo foram desfeitos
    END;

    PERFORM set_config('smartcondo.teste_limpeza', v_resultado::TEXT, FALSE);

END;
$teste$;

-- RESULTADO: "diferentes" deve ser 0 nas 7 linhas.
-- A última linha confirma que nada ficou gravado (deve ser 0).

SELECT r.perfil, r.testes, r.diferentes, r.detalhes
FROM jsonb_to_recordset(
    current_setting('smartcondo.teste_limpeza')::JSONB
) AS r (perfil TEXT, testes INTEGER, diferentes INTEGER, detalhes TEXT)
UNION ALL
SELECT 'sobras do teste', 1, count(*)::INTEGER, 'registros de exemplo no banco'
FROM (
    SELECT id FROM public.condominios WHERE nome = 'Outro condomínio (teste)'
    UNION ALL
    SELECT id FROM public.limpeza_ambientes WHERE pavimento_id = 'teste-22'
    UNION ALL
    SELECT id FROM public.limpeza_materiais WHERE nome LIKE 'Teste 22%'
    UNION ALL
    SELECT id FROM public.limpeza_equipamentos WHERE nome LIKE 'Teste 22%'
    UNION ALL
    SELECT id FROM public.chamados WHERE titulo = 'Teste 22'
) AS s;
