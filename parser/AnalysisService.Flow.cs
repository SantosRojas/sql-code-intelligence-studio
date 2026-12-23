using System.Text.RegularExpressions;
using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace SqlAnalyzer;

public sealed partial class AnalysisService
{
    [GeneratedRegex("(?<!^)([A-Z])", RegexOptions.CultureInvariant)]
    private static partial Regex PascalCaseBoundaryRegex();

    private sealed class ControlFlowGraphBuilder(string sql, CancellationToken cancellationToken)
    {
        private const string NormalExit = "normal";
        private const string BreakExit = "break";
        private const string ContinueExit = "continue";
        private const string ExceptionExit = "exception";
        private const int MaxNestingDepth = 100;

        private readonly List<FlowNode> _nodes = [];
        private readonly List<FlowEdge> _edges = [];
        private readonly List<string> _notes = [];
        private int _edgeSequence;
        private bool _wasTruncated;

        public List<FlowNode> Nodes => _nodes;
        public List<FlowEdge> Edges => _edges;
        public List<string> Notes => _notes;
        public bool WasTruncated => _wasTruncated;
        public bool HasUnresolvedControlFlow { get; private set; }

        public void Build(TSqlFragment root)
        {
            if (root is TSqlScript { Batches.Count: > 0 } script)
            {
                if (script.Batches.Count > 1)
                    _notes.Add("El script contiene varios lotes separados (por ejemplo, GO). Cada lote se representa como un flujo independiente; no se conectan entre sí.");

                for (var i = 0; i < script.Batches.Count; i++)
                {
                    var batch = script.Batches[i];
                    var flow = BuildSequence(batch.Statements, 0);
                    AddUnhandledExceptionExit(flow, batch);
                }

                AddLimitNotes();
                return;
            }

            if (root is TSqlBatch singleBatch)
            {
                var flow = BuildSequence(singleBatch.Statements, 0);
                AddUnhandledExceptionExit(flow, singleBatch);
                AddLimitNotes();
                return;
            }

            if (root is StatementList statementList)
            {
                var flow = BuildSequence(statementList.Statements, 0);
                AddUnhandledExceptionExit(flow, statementList);
                AddLimitNotes();
                return;
            }

            var rootFlow = BuildStatement(root, 0);
            AddUnhandledExceptionExit(rootFlow, root);
            AddLimitNotes();
        }

        private void AddLimitNotes()
        {
            if (_wasTruncated)
                _notes.Add($"El grafo alcanzó el límite interno de {MaxDiagramNodes} nodos o {MaxDiagramEdges} conexiones. La visualización está truncada.");
        }

        private void AddUnhandledExceptionExit(FlowFragment flow, TSqlFragment origin)
        {
            if (_wasTruncated || flow.Exits.Count == 0)
                return;

            List<FlowExit>? exceptionExits = null;
            for (var i = 0; i < flow.Exits.Count; i++)
            {
                if (flow.Exits[i].ExitType == ExceptionExit)
                    (exceptionExits ??= []).Add(flow.Exits[i]);
            }

            if (exceptionExits is null)
                return;

            var sink = AddSyntheticNode("exception", "Salida por excepción", origin, "EXCEPCIÓN NO CONTROLADA");
            if (sink is null)
                return;

            for (var i = 0; i < exceptionExits.Count; i++)
            {
                var exit = exceptionExits[i];
                AddEdge(exit.NodeId, sink.Id, exit.Label ?? "Error no controlado", "exception");
            }
        }

        private FlowFragment BuildSequence(IList<TSqlStatement>? statements, int depth)
        {
            if (statements is null || statements.Count == 0)
                return FlowFragment.Empty;

            string? entryId = null;
            var pendingExits = new List<FlowExit>();
            var seenStatement = false;

            for (var i = 0; i < statements.Count; i++)
            {
                if (_wasTruncated)
                    break;

                var statement = statements[i];
                var current = BuildStatement(statement, depth + 1);
                var currentEntryId = current.EntryId;
                if (currentEntryId is null)
                    continue;

                entryId ??= currentEntryId;

                var hasConnectable = false;
                var carried = new List<FlowExit>(pendingExits.Count + current.Exits.Count);
                for (var j = 0; j < pendingExits.Count; j++)
                {
                    var exit = pendingExits[j];
                    if (exit.ExitType == NormalExit)
                    {
                        hasConnectable = true;
                        AddEdge(exit.NodeId, currentEntryId, exit.Label, exit.EdgeKind);
                    }
                    else
                    {
                        carried.Add(exit);
                    }
                }

                if (hasConnectable)
                {
                    carried.AddRange(current.Exits);
                    pendingExits = carried;
                }
                else if (seenStatement)
                {
                    _notes.Add($"Se detectó código potencialmente inalcanzable cerca de la línea {statement.StartLine}; la ruta anterior termina con RETURN, THROW, BREAK o CONTINUE.");
                    // Keep unreachable statements visible as isolated nodes, but never let their
                    // exits leak back into the reachable control-flow graph.
                    pendingExits = carried;
                }
                else
                {
                    pendingExits = [.. current.Exits];
                }

                seenStatement = true;
            }

            return new FlowFragment(entryId, pendingExits);
        }

        private FlowFragment BuildStatement(TSqlFragment statement, int depth)
        {
            cancellationToken.ThrowIfCancellationRequested();

            if (_wasTruncated)
                return FlowFragment.Empty;

            if (depth > MaxNestingDepth)
            {
                HasUnresolvedControlFlow = true;
                _notes.Add($"Se alcanzó el límite de anidamiento ({MaxNestingDepth}) cerca de la línea {statement.StartLine}; el resto de esa rama se representa como bloque no resuelto.");
                var unresolved = AddNode("unresolved", "Límite de anidamiento", statement, null, isSynthetic: false);
                return unresolved is null
                    ? FlowFragment.Empty
                    : new FlowFragment(unresolved.Id, [new FlowExit(unresolved.Id, null, "normal", NormalExit)]);
            }

            return statement switch
            {
                IfStatement ifStatement => BuildIf(ifStatement, depth),
                WhileStatement whileStatement => BuildWhile(whileStatement, depth),
                TryCatchStatement tryCatchStatement => BuildTryCatch(tryCatchStatement, depth),
                BeginEndBlockStatement beginEndBlock => BuildBeginEndBlock(beginEndBlock, depth),
                BreakStatement => BuildTransfer(statement, "BREAK", BreakExit),
                ContinueStatement => BuildTransfer(statement, "CONTINUE", ContinueExit),
                // ScriptDom names this type "GoToStatement" (capital O); matching the
                // wrong casing silently downgraded GOTO to a generic node.
                GoToStatement => BuildUnresolvedTransfer(statement),
                ProcedureStatementBodyBase or FunctionStatementBody or TriggerStatementBody or ViewStatementBody => BuildModule(statement, depth),
                _ when IsModuleStatement(statement.GetType().Name) => BuildModule(statement, depth),
                _ => BuildSimple(statement)
            };
        }

        private FlowFragment BuildIf(IfStatement statement, int depth)
        {
            var predicate = statement.Predicate;
            var condition = AddNode("decision", "Condición IF", statement,
                predicate is null ? null : $"IF {GetSnippet(predicate)}", isSynthetic: false);
            if (condition is null)
                return FlowFragment.Empty;

            var thenStatement = statement.ThenStatement;
            var elseStatement = statement.ElseStatement;
            var thenFlow = thenStatement is null ? FlowFragment.Empty : BuildStatement(thenStatement, depth + 1);
            var elseFlow = elseStatement is null ? FlowFragment.Empty : BuildStatement(elseStatement, depth + 1);
            var thenEntryId = thenFlow.EntryId;
            var elseEntryId = elseFlow.EntryId;
            var exits = new List<FlowExit>(thenFlow.Exits.Count + elseFlow.Exits.Count + 3)
            {
                new(condition.Id, "Error en condición", "exception", ExceptionExit)
            };

            if (thenEntryId is not null)
                AddEdge(condition.Id, thenEntryId, "Sí", "branch");
            else
                exits.Add(new FlowExit(condition.Id, "Sí", "branch", NormalExit));

            exits.AddRange(thenFlow.Exits);

            if (elseStatement is not null)
            {
                if (elseEntryId is not null)
                    AddEdge(condition.Id, elseEntryId, "No", "branch");
                else
                    exits.Add(new FlowExit(condition.Id, "No", "branch", NormalExit));
                exits.AddRange(elseFlow.Exits);
            }
            else
            {
                exits.Add(new FlowExit(condition.Id, "No", "branch", NormalExit));
            }

            return new FlowFragment(condition.Id, exits);
        }

        private FlowFragment BuildWhile(WhileStatement statement, int depth)
        {
            var predicate = statement.Predicate;
            var condition = AddNode("loop", "Condición WHILE", statement,
                predicate is null ? null : $"WHILE {GetSnippet(predicate)}", isSynthetic: false);
            if (condition is null)
                return FlowFragment.Empty;

            var body = statement.Statement;
            var bodyFlow = body is null ? FlowFragment.Empty : BuildStatement(body, depth + 1);
            var bodyEntryId = bodyFlow.EntryId;
            var exits = new List<FlowExit>(bodyFlow.Exits.Count + 2)
            {
                new(condition.Id, "No", "branch", NormalExit),
                new(condition.Id, "Error en condición", "exception", ExceptionExit)
            };

            if (bodyEntryId is not null)
                AddEdge(condition.Id, bodyEntryId, "Sí", "branch");
            else
                AddEdge(condition.Id, condition.Id, "Sí · ciclo vacío", "loop");

            for (var i = 0; i < bodyFlow.Exits.Count; i++)
            {
                var exit = bodyFlow.Exits[i];
                switch (exit.ExitType)
                {
                    case BreakExit:
                        exits.Add(new FlowExit(exit.NodeId, "BREAK", "branch", NormalExit));
                        break;
                    case ContinueExit:
                        AddEdge(exit.NodeId, condition.Id, "CONTINUE", "loop");
                        break;
                    case ExceptionExit:
                        exits.Add(exit);
                        break;
                    default:
                        AddEdge(exit.NodeId, condition.Id, "Repetir", "loop");
                        break;
                }
            }

            return new FlowFragment(condition.Id, exits);
        }

        private FlowFragment BuildTryCatch(TryCatchStatement statement, int depth)
        {
            var start = AddNode("exception", "Bloque TRY / CATCH", statement, null, isSynthetic: false);
            if (start is null)
                return FlowFragment.Empty;

            var tryFlow = BuildSequence(statement.TryStatements?.Statements, depth + 1);
            var catchFlow = BuildSequence(statement.CatchStatements?.Statements, depth + 1);
            var normalExits = new List<FlowExit>();
            var escapingExits = new List<FlowExit>();
            var tryEntryId = tryFlow.EntryId;
            var catchEntryId = catchFlow.EntryId;

            if (tryEntryId is not null)
                AddEdge(start.Id, tryEntryId, "TRY · ejecución normal", "normal");
            else
                normalExits.Add(new FlowExit(start.Id, "TRY vacío", "normal", NormalExit));

            var tryExceptionExits = new List<FlowExit>();
            for (var i = 0; i < tryFlow.Exits.Count; i++)
            {
                var exit = tryFlow.Exits[i];
                if (exit.ExitType == ExceptionExit)
                    tryExceptionExits.Add(exit);
                else if (exit.ExitType == NormalExit)
                    normalExits.Add(exit);
                else
                    escapingExits.Add(exit);
            }

            if (catchEntryId is null)
            {
                // An empty CATCH still handles an exception and then continues normally.
                var emptyCatch = AddSyntheticNode("exception", "CATCH vacío", statement, "MANEJAR EXCEPCIÓN Y CONTINUAR");
                if (emptyCatch is not null)
                {
                    for (var i = 0; i < tryExceptionExits.Count; i++)
                        AddEdge(tryExceptionExits[i].NodeId, emptyCatch.Id, "CATCH · excepción", "exception");
                    if (tryExceptionExits.Count > 0)
                        normalExits.Add(new FlowExit(emptyCatch.Id, null, "normal", NormalExit));
                }
                else
                {
                    escapingExits.AddRange(tryExceptionExits);
                }
                _notes.Add($"El bloque CATCH de la línea {statement.StartLine} está vacío o no expone sentencias; se representa como manejador vacío.");
            }
            else
            {
                for (var i = 0; i < tryExceptionExits.Count; i++)
                    AddEdge(tryExceptionExits[i].NodeId, catchEntryId, "CATCH · excepción posible", "exception");
                if (tryExceptionExits.Count > 0)
                {
                    for (var i = 0; i < catchFlow.Exits.Count; i++)
                    {
                        var exit = catchFlow.Exits[i];
                        if (exit.ExitType == NormalExit)
                            normalExits.Add(exit);
                        else
                            escapingExits.Add(exit);
                    }
                }
                else
                {
                    _notes.Add($"El CATCH de la línea {statement.StartLine} no tiene una entrada de excepción reconocida desde TRY; se conserva visible, pero sin conectarlo a una ruta inalcanzable.");
                }
            }

            if (normalExits.Count == 0)
                return new FlowFragment(start.Id, escapingExits);

            var merge = AddSyntheticNode("merge", "Continuación", statement, "Convergencia de rutas normales");
            if (merge is null)
                return new FlowFragment(start.Id, escapingExits);

            for (var i = 0; i < normalExits.Count; i++)
            {
                var exit = normalExits[i];
                AddEdge(exit.NodeId, merge.Id, exit.Label, exit.EdgeKind);
            }

            escapingExits.Add(new FlowExit(merge.Id, null, "normal", NormalExit));
            return new FlowFragment(start.Id, escapingExits);
        }

        private FlowFragment BuildBeginEndBlock(BeginEndBlockStatement statement, int depth)
        {
            var start = AddNode("block", "Bloque BEGIN", statement, "BEGIN", isSynthetic: false);
            if (start is null)
                return FlowFragment.Empty;

            var body = BuildSequence(statement.StatementList?.Statements, depth + 1);
            var bodyEntryId = body.EntryId;
            if (bodyEntryId is null)
            {
                var endEmpty = AddSyntheticNode("block", "END", statement, "Bloque vacío");
                if (endEmpty is not null)
                    AddEdge(start.Id, endEmpty.Id, "END", "normal");
                return new FlowFragment(start.Id, endEmpty is null ? [] : [new FlowExit(endEmpty.Id, null, "normal", NormalExit)]);
            }

            AddEdge(start.Id, bodyEntryId, "BEGIN", "normal");
            var normalExits = new List<FlowExit>();
            var escaping = new List<FlowExit>();
            for (var i = 0; i < body.Exits.Count; i++)
            {
                var exit = body.Exits[i];
                if (exit.ExitType == NormalExit)
                    normalExits.Add(exit);
                else
                    escaping.Add(exit);
            }

            if (normalExits.Count == 0)
                return new FlowFragment(start.Id, escaping);

            var end = AddSyntheticNode("block", "Fin de bloque", statement, "END");
            if (end is null)
                return new FlowFragment(start.Id, escaping);

            for (var i = 0; i < normalExits.Count; i++)
            {
                var exit = normalExits[i];
                AddEdge(exit.NodeId, end.Id, exit.Label, exit.EdgeKind);
            }

            escaping.Add(new FlowExit(end.Id, null, "normal", NormalExit));
            return new FlowFragment(start.Id, escaping);
        }

        private FlowFragment BuildModule(TSqlFragment statement, int depth)
        {
            var moduleName = statement.GetType().Name
                .Replace("Statement", string.Empty, StringComparison.Ordinal)
                .Replace("CreateOrAlter", "CREATE OR ALTER ", StringComparison.Ordinal)
                .Replace("Create", "CREATE ", StringComparison.Ordinal)
                .Replace("Alter", "ALTER ", StringComparison.Ordinal);
            var header = AddNode("module", moduleName, statement, null, isSynthetic: false);
            if (header is null)
                return FlowFragment.Empty;

            var statements = ResolveModuleStatements(statement);
            FlowFragment body;

            if (statements is { Count: > 0 })
            {
                body = BuildSequence(statements, depth + 1);
            }
            else
            {
                // Inline table-valued functions and views expose a SELECT expression rather
                // than a procedural StatementList. Preserve that query as a visible node.
                var select = (statement as ViewStatementBody)?.SelectStatement
                    ?? AstReflectionHelper.FindFirstDescendant<SelectStatement>(statement);
                if (select is not null)
                {
                    body = BuildStatement(select, depth + 1);
                }
                else
                {
                    HasUnresolvedControlFlow = true;
                    _notes.Add($"No se pudo identificar un cuerpo ejecutable para {moduleName} en la línea {statement.StartLine}; solo se muestra la declaración del objeto.");
                    body = FlowFragment.Empty;
                }
            }

            var bodyEntryId = body.EntryId;
            if (bodyEntryId is null)
                return new FlowFragment(header.Id, [new FlowExit(header.Id, null, "normal", NormalExit)]);

            AddEdge(header.Id, bodyEntryId, "CUERPO", "normal");
            return new FlowFragment(header.Id, body.Exits);
        }

        private static IList<TSqlStatement>? ResolveModuleStatements(TSqlFragment statement) => statement switch
        {
            ProcedureStatementBodyBase { StatementList.Statements.Count: > 0 } proc => proc.StatementList.Statements,
            TriggerStatementBody { StatementList.Statements.Count: > 0 } trig => trig.StatementList.Statements,
            _ => AstReflectionHelper.FindFirstDescendant<StatementList>(statement)?.Statements
        };

        private FlowFragment BuildUnresolvedTransfer(TSqlFragment statement)
        {
            HasUnresolvedControlFlow = true;
            _notes.Add($"GOTO en la línea {statement.StartLine}: el salto a etiqueta no se ha resuelto en esta versión. La ruta se deja abierta como flujo parcial para evitar inventar una conexión.");
            var node = AddNode("unresolved", "GOTO · salto no resuelto", statement, null, isSynthetic: false);
            return node is null ? FlowFragment.Empty : new FlowFragment(node.Id, []);
        }

        private FlowFragment BuildTransfer(TSqlFragment statement, string title, string exitType)
        {
            var node = AddNode("terminal", title, statement, null, isSynthetic: false);
            return node is null
                ? FlowFragment.Empty
                : new FlowFragment(node.Id, [new FlowExit(node.Id, title, "terminal", exitType)]);
        }

        private FlowFragment BuildSimple(TSqlFragment statement)
        {
            var (kind, title) = DescribeStatement(statement);
            var node = AddNode(kind, title, statement, null, isSynthetic: false);
            if (node is null)
                return FlowFragment.Empty;

            if (statement is ExecuteStatement executeStatement &&
                executeStatement.ExecuteSpecification?.ExecutableEntity is not ExecutableProcedureReference)
            {
                HasUnresolvedControlFlow = true;
                _notes.Add($"EXEC de la línea {statement.StartLine}: el destino se construye dinámicamente o no se pudo resolver como procedimiento estático; no se puede expandir su flujo interno.");
            }

            if (statement is DeclareCursorStatement
                or OpenCursorStatement
                or FetchCursorStatement
                or CloseCursorStatement
                or DeallocateCursorStatement)
            {
                HasUnresolvedControlFlow = true;
                _notes.Add($"Operación de cursor en la línea {statement.StartLine}: la semántica FETCH/estado del cursor no se representa como bifurcación en esta versión.");
            }

            if (statement is ReturnStatement)
                return new FlowFragment(node.Id, []);

            if (statement is ThrowStatement)
                return new FlowFragment(node.Id, [new FlowExit(node.Id, "THROW", "exception", ExceptionExit)]);

            if (statement is RaiseErrorStatement)
            {
                _notes.Add($"RAISERROR en la línea {statement.StartLine}: el efecto depende de la severidad y el contexto; se representan una continuación posible y una transferencia a CATCH o salida de excepción.");
                return new FlowFragment(node.Id,
                [
                    new FlowExit(node.Id, null, "normal", NormalExit),
                    new FlowExit(node.Id, "RAISERROR", "exception", ExceptionExit)
                ]);
            }

            // Any SQL statement may fail at runtime (constraints, conversion, permissions,
            // deadlocks, arithmetic errors, etc.). Keep that possibility explicit so a
            // surrounding TRY/CATCH can receive an exception edge.
            return new FlowFragment(node.Id,
            [
                new FlowExit(node.Id, null, "normal", NormalExit),
                new FlowExit(node.Id, "Error posible", "exception", ExceptionExit)
            ]);
        }

        private FlowNode? AddNode(string kind, string title, TSqlFragment fragment, string? snippet, bool isSynthetic)
        {
            if (_nodes.Count >= MaxDiagramNodes)
            {
                _wasTruncated = true;
                return null;
            }

            var text = snippet is null ? GetSnippet(fragment) : Truncate(snippet);
            var startLine = Math.Max(1, fragment.StartLine);
            var node = new FlowNode(
                $"n{_nodes.Count + 1}",
                kind,
                title,
                startLine,
                Math.Max(startLine, GetEndLine(fragment)),
                text,
                isSynthetic);
            _nodes.Add(node);
            return node;
        }

        private FlowNode? AddSyntheticNode(string kind, string title, TSqlFragment fragment, string snippet) =>
            AddNode(kind, title, fragment, snippet, isSynthetic: true);

        private void AddEdge(string source, string target, string? label, string kind)
        {
            if (_edges.Count >= MaxDiagramEdges)
            {
                _wasTruncated = true;
                return;
            }

            _edges.Add(new FlowEdge($"e{++_edgeSequence}", source, target, label, kind));
        }

        private string GetSnippet(TSqlFragment fragment)
        {
            var start = Math.Clamp(fragment.StartOffset, 0, sql.Length);
            var length = Math.Clamp(fragment.FragmentLength, 0, sql.Length - start);
            var span = sql.AsSpan(start, length).Trim();
            return span.Length <= MaxSnippetLength
                ? span.ToString()
                : string.Concat(span[..MaxSnippetLength], " …");
        }

        private int GetEndLine(TSqlFragment fragment)
        {
            var start = Math.Clamp(fragment.StartOffset, 0, sql.Length);
            var length = Math.Clamp(fragment.FragmentLength, 0, sql.Length - start);
            var newlines = sql.AsSpan(start, length).Count('\n');
            return Math.Max(fragment.StartLine, fragment.StartLine + newlines);
        }

        private static string Truncate(string value) => value.Length <= MaxSnippetLength
            ? value
            : string.Concat(value.AsSpan(0, MaxSnippetLength), " …");

        private static (string Kind, string Title) DescribeStatement(TSqlFragment statement) => statement switch
        {
            SelectStatement => ("query", "Consulta SELECT"),
            InsertStatement => ("write", "Inserción INSERT"),
            UpdateStatement => ("write", "Actualización UPDATE"),
            DeleteStatement => ("write", "Eliminación DELETE"),
            MergeStatement => ("write", "Operación MERGE"),
            ExecuteStatement => ("call", "Llamada EXEC"),
            ThrowStatement => ("exception", "Lanzamiento THROW"),
            RaiseErrorStatement => ("exception", "RAISERROR"),
            ReturnStatement => ("terminal", "RETURN"),
            BeginTransactionStatement => ("transaction", "BEGIN TRANSACTION"),
            CommitTransactionStatement => ("transaction", "COMMIT TRANSACTION"),
            RollbackTransactionStatement => ("transaction", "ROLLBACK TRANSACTION"),
            DeclareVariableStatement => ("declaration", "Declaración de variables"),
            SetVariableStatement => ("assignment", "Asignación SET"),
            PrintStatement => ("statement", "PRINT"),
            WaitForStatement => ("statement", "WAITFOR"),
            _ => ("statement", Humanize(statement.GetType().Name))
        };

        private static string Humanize(string typeName)
        {
            var name = typeName.EndsWith("Statement", StringComparison.Ordinal)
                ? typeName[..^"Statement".Length]
                : typeName;
            return PascalCaseBoundaryRegex().Replace(name, " $1").Trim();
        }

        private static bool IsModuleStatement(string typeName) =>
            typeName.Contains("ProcedureStatement", StringComparison.Ordinal) ||
            typeName.Contains("FunctionStatement", StringComparison.Ordinal) ||
            typeName.Contains("TriggerStatement", StringComparison.Ordinal) ||
            typeName.Contains("ViewStatement", StringComparison.Ordinal);

        private sealed record FlowFragment(string? EntryId, List<FlowExit> Exits)
        {
            public static FlowFragment Empty { get; } = new(null, []);
        }

        private sealed record FlowExit(string NodeId, string? Label, string EdgeKind, string ExitType);
    }
}
