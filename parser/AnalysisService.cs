using System.Collections;
using System.Reflection;
using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace SqlAnalyzer;

public sealed class AnalysisService
{
    public static readonly int[] SupportedCompatibilityLevels = [100, 110, 120, 130, 140, 150, 160, 170, 180];
    private const int MaxDiagramNodes = 400;
    private const int MaxDiagramEdges = 1_200;
    private const int MaxSnippetLength = 520;

    public AnalyzeResponse Analyze(string sql, int compatibilityLevel)
    {
        ArgumentNullException.ThrowIfNull(sql);
        if (sql.Length == 0)
            throw new ArgumentException("El código SQL está vacío.", nameof(sql));

        var parser = CreateParser(compatibilityLevel);
        var fragment = parser.Parse(new StringReader(sql), out IList<ParseError> parseErrors);
        var diagnostics = parseErrors
            .Select(error => new ParseDiagnostic(error.Message, error.Line, error.Column, error.Number))
            .ToArray();

        var graph = new ControlFlowGraphBuilder(sql);
        graph.Build(fragment);

        var dependencies = CollectDependencies(fragment)
            .OrderBy(item => item.Line)
            .ThenBy(item => item.Name, StringComparer.OrdinalIgnoreCase)
            .ToArray();

        var lineage = DataLineageAnalyzer.Analyze(fragment);
        if (parseErrors.Count > 0)
        {
            lineage = lineage with
            {
                Notes = lineage.Notes.Append("El parser encontró errores de sintaxis; el linaje generado es parcial.").ToArray(),
                IsComplete = false
            };
        }

        var notes = new List<string>
        {
            "El diagrama representa el flujo de control estático reconocido en el AST: las ramas IF/ELSE se separan, los ciclos WHILE regresan a su condición y las rutas TRY/CATCH convergen cuando terminan normalmente.",
            "El análisis no ejecuta SQL. Conserva una salida de excepción posible para cada sentencia ejecutable y la conecta con CATCH o con una salida no controlada; esto expresa posibilidad, no certeza de error.",
            "No puede determinar valores de variables, resultados de consultas ni qué instrucciones producirán una excepción en tiempo de ejecución.",
            "Las instrucciones SQL dinámicas, nombres construidos en tiempo de ejecución, GOTO y algunas transferencias de control especiales pueden limitar la precisión del grafo. Revisa los nodos y notas marcados como aproximados."
        };

        notes.AddRange(graph.Notes);
        if (parseErrors.Count > 0)
            notes.Add("El parser encontró errores de sintaxis; el flujo generado es parcial y no debe considerarse completo.");

        return new AnalyzeResponse(
            parseErrors.Count == 0,
            $"TSql{compatibilityLevel}Parser",
            diagnostics,
            graph.Nodes,
            graph.Edges,
            dependencies,
            notes.Distinct(StringComparer.Ordinal).ToArray(),
            parseErrors.Count == 0 && !graph.WasTruncated && !graph.HasUnresolvedControlFlow,
            lineage);
    }

    private static TSqlParser CreateParser(int level) => level switch
    {
        100 => new TSql100Parser(initialQuotedIdentifiers: true),
        110 => new TSql110Parser(initialQuotedIdentifiers: true),
        120 => new TSql120Parser(initialQuotedIdentifiers: true),
        130 => new TSql130Parser(initialQuotedIdentifiers: true),
        140 => new TSql140Parser(initialQuotedIdentifiers: true),
        150 => new TSql150Parser(initialQuotedIdentifiers: true),
        160 => new TSql160Parser(initialQuotedIdentifiers: true),
        170 => new TSql170Parser(initialQuotedIdentifiers: true),
        180 => new TSql180Parser(initialQuotedIdentifiers: true),
        _ => throw new ArgumentOutOfRangeException(nameof(level), "Nivel T-SQL no soportado.")
    };

    private static IReadOnlyList<Dependency> CollectDependencies(TSqlFragment root)
    {
        var result = new Dictionary<string, Dependency>(StringComparer.OrdinalIgnoreCase);
        var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
        var stack = new Stack<(TSqlFragment Fragment, IReadOnlySet<string> CteNames)>();
        stack.Push((root, new HashSet<string>(StringComparer.OrdinalIgnoreCase)));

        while (stack.Count > 0)
        {
            var (current, inheritedCtes) = stack.Pop();
            if (!visited.Add(current))
                continue;
            var scopedCtes = current is TSqlStatement
                ? CollectCommonTableExpressionNames(current)
                : inheritedCtes;

            var typeName = current.GetType().Name;
            if (typeName is "NamedTableReference" or "SchemaObjectFunctionTableReference" or "ExecuteStatement")
            {
                var schemaObject = FindFirstDescendant(current, "SchemaObjectName");
                if (schemaObject is not null)
                {
                    var name = ReadSchemaObjectName(schemaObject);
                    var parts = ReadSchemaObjectParts(schemaObject);
                    var isCteReference = typeName == "NamedTableReference" &&
                        parts.Count == 1 && scopedCtes.Contains(parts[0]);
                    if (!string.IsNullOrWhiteSpace(name) && !isCteReference)
                    {
                        var kind = typeName == "ExecuteStatement" ? "procedure" :
                            typeName == "SchemaObjectFunctionTableReference" ? "function" : "table-or-view";
                        AddStructuredDependency(result, name, kind, current.StartLine, parts);
                    }
                }
            }

            // A schema-qualified scalar UDF is represented by FunctionCall +
            // MultiPartIdentifierCallTarget, not by SchemaObjectFunctionTableReference.
            if (typeName == "FunctionCall")
            {
                var callTarget = current.GetType().GetProperty("CallTarget", BindingFlags.Public | BindingFlags.Instance)?.GetValue(current) as TSqlFragment;
                if (callTarget?.GetType().Name == "MultiPartIdentifierCallTarget")
                {
                    var multipart = FindFirstDescendant(callTarget, "MultiPartIdentifier");
                    IReadOnlyList<string> ownerParts = multipart is null
                        ? Array.Empty<string>()
                        : ReadSchemaObjectParts(multipart);
                    var functionName = current.GetType().GetProperty("FunctionName", BindingFlags.Public | BindingFlags.Instance)?.GetValue(current);
                    var functionValue = functionName?.GetType().GetProperty("Value", BindingFlags.Public | BindingFlags.Instance)?.GetValue(functionName)?.ToString();
                    if (ownerParts.Count > 0 && !string.IsNullOrWhiteSpace(functionValue))
                    {
                        var parts = ownerParts.Append(functionValue).ToArray();
                        AddStructuredDependency(result, string.Join(".", parts), "function", current.StartLine, parts);
                    }
                }
            }

            foreach (var child in GetChildren(current))
                stack.Push((child, scopedCtes));
        }

        return result.Values.ToArray();
    }


    private static void AddStructuredDependency(
        Dictionary<string, Dependency> result,
        string name,
        string kind,
        int line,
        IReadOnlyList<string> parts)
    {
        if (string.IsNullOrWhiteSpace(name) || parts.Count == 0)
            return;

        var objectName = parts[^1];
        var schemaName = parts.Count >= 2 ? parts[^2] : null;
        var databaseName = parts.Count >= 3 ? parts[^3] : null;
        var serverName = parts.Count >= 4 ? parts[^4] : null;
        result.TryAdd(
            $"{kind}:{name}",
            new Dependency(
                name,
                kind,
                Math.Max(1, line),
                schemaName,
                objectName,
                databaseName,
                serverName));
    }

    private static HashSet<string> CollectCommonTableExpressionNames(TSqlFragment root)
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
        var stack = new Stack<TSqlFragment>();
        stack.Push(root);
        while (stack.Count > 0)
        {
            var current = stack.Pop();
            if (!visited.Add(current))
                continue;
            if (current.GetType().Name == "CommonTableExpression")
            {
                var expressionName = current.GetType().GetProperty("ExpressionName", BindingFlags.Public | BindingFlags.Instance)?.GetValue(current);
                var value = expressionName?.GetType().GetProperty("Value", BindingFlags.Public | BindingFlags.Instance)?.GetValue(expressionName)?.ToString();
                if (!string.IsNullOrWhiteSpace(value))
                    names.Add(value);
            }
            foreach (var child in GetChildren(current))
                stack.Push(child);
        }
        return names;
    }

    private static TSqlFragment? FindFirstDescendant(TSqlFragment root, string typeName)
    {
        var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
        var stack = new Stack<TSqlFragment>();
        stack.Push(root);
        while (stack.Count > 0)
        {
            var current = stack.Pop();
            if (!visited.Add(current))
                continue;
            if (current.GetType().Name == typeName)
                return current;
            foreach (var child in GetChildren(current).Reverse())
                stack.Push(child);
        }
        return null;
    }

    private static string ReadSchemaObjectName(TSqlFragment fragment) =>
        string.Join(".", ReadSchemaObjectParts(fragment));

    private static IReadOnlyList<string> ReadSchemaObjectParts(TSqlFragment fragment)
    {
        var identifiersProperty = fragment.GetType().GetProperty("Identifiers", BindingFlags.Public | BindingFlags.Instance);
        if (identifiersProperty?.GetValue(fragment) is not IEnumerable identifiers)
            return [];

        var parts = new List<string>();
        foreach (var identifier in identifiers)
        {
            if (identifier is null)
                continue;
            var value = identifier.GetType().GetProperty("Value")?.GetValue(identifier)?.ToString();
            if (!string.IsNullOrWhiteSpace(value))
                parts.Add(value);
        }
        return parts;
    }

    private static IEnumerable<TSqlFragment> GetChildren(TSqlFragment fragment)
    {
        foreach (var property in fragment.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (!property.CanRead || property.GetIndexParameters().Length != 0 ||
                property.Name is "ScriptTokenStream" or "FirstTokenIndex" or "LastTokenIndex")
                continue;

            object? value;
            try { value = property.GetValue(fragment); }
            catch (TargetInvocationException) { continue; }

            if (value is TSqlFragment child)
            {
                yield return child;
                continue;
            }

            if (value is IEnumerable enumerable && value is not string)
            {
                foreach (var item in enumerable)
                    if (item is TSqlFragment childItem)
                        yield return childItem;
            }
        }
    }

    private sealed class ControlFlowGraphBuilder(string sql)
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

        public IReadOnlyList<FlowNode> Nodes => _nodes;
        public IReadOnlyList<FlowEdge> Edges => _edges;
        public IReadOnlyList<string> Notes => _notes;
        public bool WasTruncated => _wasTruncated;
        public bool HasUnresolvedControlFlow { get; private set; }

        public void Build(TSqlFragment root)
        {
            var batches = GetPropertyFragments(root, "Batches").ToArray();
            if (root.GetType().Name == "TSqlScript" && batches.Length > 0)
            {
                if (batches.Length > 1)
                    _notes.Add("El script contiene varios lotes separados (por ejemplo, GO). Cada lote se representa como un flujo independiente; no se conectan entre sí.");

                foreach (var batch in batches)
                {
                    var flow = BuildSequence(GetPropertyFragments(batch, "Statements").ToArray(), 0);
                    AddUnhandledExceptionExit(flow, batch);
                }
                AddLimitNotes();
                return;
            }

            if (root.GetType().Name == "TSqlBatch")
            {
                var flow = BuildSequence(GetPropertyFragments(root, "Statements").ToArray(), 0);
                AddUnhandledExceptionExit(flow, root);
                AddLimitNotes();
                return;
            }

            if (root.GetType().Name == "StatementList")
            {
                var flow = BuildSequence(GetPropertyFragments(root, "Statements").ToArray(), 0);
                AddUnhandledExceptionExit(flow, root);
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
            var exceptionExits = flow.Exits.Where(exit => exit.ExitType == ExceptionExit).ToArray();
            if (exceptionExits.Length == 0 || _wasTruncated)
                return;

            var sink = AddSyntheticNode("exception", "Salida por excepción", origin, "EXCEPCIÓN NO CONTROLADA");
            if (sink is null)
                return;

            foreach (var exit in exceptionExits)
                AddEdge(exit.NodeId, sink.Id, exit.Label ?? "Error no controlado", "exception");
        }

        private FlowFragment BuildSequence(IReadOnlyList<TSqlFragment> statements, int depth)
        {
            string? entryId = null;
            var pendingExits = new List<FlowExit>();
            var seenStatement = false;

            foreach (var statement in statements)
            {
                if (_wasTruncated)
                    break;

                var current = BuildStatement(statement, depth + 1);
                var currentEntryId = current.EntryId;
                if (currentEntryId is null)
                    continue;

                entryId ??= currentEntryId;

                var connectable = pendingExits.Where(exit => exit.ExitType == NormalExit).ToArray();
                var carried = pendingExits.Where(exit => exit.ExitType != NormalExit).ToList();
                if (connectable.Length > 0)
                {
                    foreach (var exit in connectable)
                        AddEdge(exit.NodeId, currentEntryId, exit.Label, exit.EdgeKind);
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
                    pendingExits = current.Exits.ToList();
                }

                seenStatement = true;
            }

            return new FlowFragment(entryId, pendingExits);
        }

        private FlowFragment BuildStatement(TSqlFragment statement, int depth)
        {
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

            var typeName = statement.GetType().Name;
            return typeName switch
            {
                "IfStatement" => BuildIf(statement, depth),
                "WhileStatement" => BuildWhile(statement, depth),
                "TryCatchStatement" => BuildTryCatch(statement, depth),
                "BeginEndBlockStatement" => BuildBeginEndBlock(statement, depth),
                "BreakStatement" => BuildTransfer(statement, "BREAK", BreakExit),
                "ContinueStatement" => BuildTransfer(statement, "CONTINUE", ContinueExit),
                // ScriptDom names this type "GoToStatement" (capital O); matching the
                // wrong casing silently downgraded GOTO to a generic node.
                "GoToStatement" => BuildUnresolvedTransfer(statement),
                _ when IsModuleStatement(typeName) => BuildModule(statement, depth),
                _ => BuildSimple(statement)
            };
        }

        private FlowFragment BuildIf(TSqlFragment statement, int depth)
        {
            var predicate = GetPropertyFragment(statement, "Predicate");
            var condition = AddNode("decision", "Condición IF", statement,
                predicate is null ? null : $"IF {GetSnippet(predicate)}", isSynthetic: false);
            if (condition is null)
                return FlowFragment.Empty;

            var thenStatement = GetPropertyFragment(statement, "ThenStatement");
            var elseStatement = GetPropertyFragment(statement, "ElseStatement");
            var thenFlow = thenStatement is null ? FlowFragment.Empty : BuildStatement(thenStatement, depth + 1);
            var elseFlow = elseStatement is null ? FlowFragment.Empty : BuildStatement(elseStatement, depth + 1);
            var thenEntryId = thenFlow.EntryId;
            var elseEntryId = elseFlow.EntryId;
            var exits = new List<FlowExit>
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

        private FlowFragment BuildWhile(TSqlFragment statement, int depth)
        {
            var predicate = GetPropertyFragment(statement, "Predicate");
            var condition = AddNode("loop", "Condición WHILE", statement,
                predicate is null ? null : $"WHILE {GetSnippet(predicate)}", isSynthetic: false);
            if (condition is null)
                return FlowFragment.Empty;

            var body = GetPropertyFragment(statement, "Statement");
            var bodyFlow = body is null ? FlowFragment.Empty : BuildStatement(body, depth + 1);
            var bodyEntryId = bodyFlow.EntryId;
            var exits = new List<FlowExit>
            {
                new(condition.Id, "No", "branch", NormalExit),
                new(condition.Id, "Error en condición", "exception", ExceptionExit)
            };

            if (bodyEntryId is not null)
                AddEdge(condition.Id, bodyEntryId, "Sí", "branch");
            else
                AddEdge(condition.Id, condition.Id, "Sí · ciclo vacío", "loop");

            foreach (var exit in bodyFlow.Exits)
            {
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

        private FlowFragment BuildTryCatch(TSqlFragment statement, int depth)
        {
            var start = AddNode("exception", "Bloque TRY / CATCH", statement, null, isSynthetic: false);
            if (start is null)
                return FlowFragment.Empty;

            var tryStatements = GetStatementList(statement, "TryStatements");
            var catchStatements = GetStatementList(statement, "CatchStatements");
            var tryFlow = BuildSequence(tryStatements, depth + 1);
            var catchFlow = BuildSequence(catchStatements, depth + 1);
            var normalExits = new List<FlowExit>();
            var escapingExits = new List<FlowExit>();
            var tryEntryId = tryFlow.EntryId;
            var catchEntryId = catchFlow.EntryId;

            if (tryEntryId is not null)
                AddEdge(start.Id, tryEntryId, "TRY · ejecución normal", "normal");
            else
                normalExits.Add(new FlowExit(start.Id, "TRY vacío", "normal", NormalExit));

            var tryExceptionExits = tryFlow.Exits.Where(exit => exit.ExitType == ExceptionExit).ToArray();
            if (catchEntryId is null)
            {
                // An empty CATCH still handles an exception and then continues normally.
                var emptyCatch = AddSyntheticNode("exception", "CATCH vacío", statement, "MANEJAR EXCEPCIÓN Y CONTINUAR");
                if (emptyCatch is not null)
                {
                    foreach (var exit in tryExceptionExits)
                        AddEdge(exit.NodeId, emptyCatch.Id, "CATCH · excepción", "exception");
                    if (tryExceptionExits.Length > 0)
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
                foreach (var exit in tryExceptionExits)
                    AddEdge(exit.NodeId, catchEntryId, "CATCH · excepción posible", "exception");
                if (tryExceptionExits.Length > 0)
                {
                    normalExits.AddRange(catchFlow.Exits.Where(exit => exit.ExitType == NormalExit));
                    escapingExits.AddRange(catchFlow.Exits.Where(exit => exit.ExitType != NormalExit));
                }
                else
                {
                    _notes.Add($"El CATCH de la línea {statement.StartLine} no tiene una entrada de excepción reconocida desde TRY; se conserva visible, pero sin conectarlo a una ruta inalcanzable.");
                }
            }

            normalExits.AddRange(tryFlow.Exits.Where(exit => exit.ExitType == NormalExit));
            escapingExits.AddRange(tryFlow.Exits.Where(exit => exit.ExitType is not NormalExit and not ExceptionExit));

            if (normalExits.Count == 0)
                return new FlowFragment(start.Id, escapingExits);

            var merge = AddSyntheticNode("merge", "Continuación", statement, "Convergencia de rutas normales");
            if (merge is null)
                return new FlowFragment(start.Id, escapingExits);

            foreach (var exit in normalExits)
                AddEdge(exit.NodeId, merge.Id, exit.Label, exit.EdgeKind);

            escapingExits.Add(new FlowExit(merge.Id, null, "normal", NormalExit));
            return new FlowFragment(start.Id, escapingExits);
        }

        private FlowFragment BuildBeginEndBlock(TSqlFragment statement, int depth)
        {
            var start = AddNode("block", "Bloque BEGIN", statement, "BEGIN", isSynthetic: false);
            if (start is null)
                return FlowFragment.Empty;

            var bodyStatements = GetStatementList(statement, "StatementList");
            var body = BuildSequence(bodyStatements, depth + 1);
            var bodyEntryId = body.EntryId;
            if (bodyEntryId is null)
            {
                var endEmpty = AddSyntheticNode("block", "END", statement, "Bloque vacío");
                if (endEmpty is not null)
                    AddEdge(start.Id, endEmpty.Id, "END", "normal");
                return new FlowFragment(start.Id, endEmpty is null ? [] : [new FlowExit(endEmpty.Id, null, "normal", NormalExit)]);
            }

            AddEdge(start.Id, bodyEntryId, "BEGIN", "normal");
            var normalExits = body.Exits.Where(exit => exit.ExitType == NormalExit).ToArray();
            var escaping = body.Exits.Where(exit => exit.ExitType != NormalExit).ToList();
            if (normalExits.Length == 0)
                return new FlowFragment(start.Id, escaping);

            var end = AddSyntheticNode("block", "Fin de bloque", statement, "END");
            if (end is null)
                return new FlowFragment(start.Id, escaping);
            foreach (var exit in normalExits)
                AddEdge(exit.NodeId, end.Id, exit.Label, exit.EdgeKind);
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

            var statementList = FindFirstStatementList(statement);
            IReadOnlyList<TSqlFragment> statements = statementList is null
                ? Array.Empty<TSqlFragment>()
                : GetPropertyFragments(statementList, "Statements").ToArray();
            FlowFragment body;

            if (statements.Count > 0)
            {
                body = BuildSequence(statements, depth + 1);
            }
            else
            {
                // Inline table-valued functions and views expose a SELECT expression rather
                // than a procedural StatementList. Preserve that query as a visible node.
                var select = FindFirstDescendant(statement, "SelectStatement");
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
            var typeName = statement.GetType().Name;
            var (kind, title) = DescribeStatement(typeName);
            var node = AddNode(kind, title, statement, null, isSynthetic: false);
            if (node is null)
                return FlowFragment.Empty;

            if (typeName == "ExecuteStatement")
            {
                var executeSpecification = GetPropertyFragment(statement, "ExecuteSpecification");
                var executableEntity = executeSpecification is null
                    ? null
                    : GetPropertyFragment(executeSpecification, "ExecutableEntity");
                if (executableEntity is null || executableEntity.GetType().Name != "ExecutableProcedureReference")
                {
                    HasUnresolvedControlFlow = true;
                    _notes.Add($"EXEC de la línea {statement.StartLine}: el destino se construye dinámicamente o no se pudo resolver como procedimiento estático; no se puede expandir su flujo interno.");
                }
            }

            if (typeName is "DeclareCursorStatement" or "OpenCursorStatement" or "FetchCursorStatement" or "CloseCursorStatement" or "DeallocateCursorStatement")
            {
                HasUnresolvedControlFlow = true;
                _notes.Add($"Operación de cursor en la línea {statement.StartLine}: la semántica FETCH/estado del cursor no se representa como bifurcación en esta versión.");
            }

            if (typeName == "ReturnStatement")
                return new FlowFragment(node.Id, []);

            if (typeName == "ThrowStatement")
                return new FlowFragment(node.Id, [new FlowExit(node.Id, "THROW", "exception", ExceptionExit)]);

            if (typeName == "RaiserrorStatement")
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

            var text = snippet ?? GetSnippet(fragment);
            var node = new FlowNode(
                $"n{_nodes.Count + 1}",
                kind,
                title,
                Math.Max(1, fragment.StartLine),
                Math.Max(Math.Max(1, fragment.StartLine), GetEndLine(fragment)),
                Truncate(text),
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
            var source = sql.Substring(start, length).Trim();
            return Truncate(source);
        }

        private int GetEndLine(TSqlFragment fragment)
        {
            var start = Math.Clamp(fragment.StartOffset, 0, sql.Length);
            var length = Math.Clamp(fragment.FragmentLength, 0, sql.Length - start);
            return Math.Max(fragment.StartLine, fragment.StartLine + sql.Substring(start, length).Count(character => character == '\n'));
        }

        private static string Truncate(string value) => value.Length <= MaxSnippetLength
            ? value
            : value[..MaxSnippetLength] + " …";

        private static (string Kind, string Title) DescribeStatement(string typeName)
        {
            var known = typeName switch
            {
                "SelectStatement" => ("query", "Consulta SELECT"),
                "InsertStatement" => ("write", "Inserción INSERT"),
                "UpdateStatement" => ("write", "Actualización UPDATE"),
                "DeleteStatement" => ("write", "Eliminación DELETE"),
                "MergeStatement" => ("write", "Operación MERGE"),
                "ExecuteStatement" => ("call", "Llamada EXEC"),
                "ThrowStatement" => ("exception", "Lanzamiento THROW"),
                "RaiserrorStatement" => ("exception", "RAISERROR"),
                "ReturnStatement" => ("terminal", "RETURN"),
                "BeginTransactionStatement" => ("transaction", "BEGIN TRANSACTION"),
                "CommitTransactionStatement" => ("transaction", "COMMIT TRANSACTION"),
                "RollbackTransactionStatement" => ("transaction", "ROLLBACK TRANSACTION"),
                "DeclareVariableStatement" => ("declaration", "Declaración de variables"),
                "SetVariableStatement" => ("assignment", "Asignación SET"),
                "PrintStatement" => ("statement", "PRINT"),
                "WaitForStatement" => ("statement", "WAITFOR"),
                _ => ("statement", Humanize(typeName))
            };
            return known;
        }

        private static string Humanize(string typeName)
        {
            var name = typeName.EndsWith("Statement", StringComparison.Ordinal)
                ? typeName[..^"Statement".Length]
                : typeName;
            var result = System.Text.RegularExpressions.Regex.Replace(name, "(?<!^)([A-Z])", " $1");
            return result.Trim();
        }

        private static bool IsModuleStatement(string typeName) =>
            typeName.Contains("ProcedureStatement", StringComparison.Ordinal) ||
            typeName.Contains("FunctionStatement", StringComparison.Ordinal) ||
            typeName.Contains("TriggerStatement", StringComparison.Ordinal) ||
            typeName.Contains("ViewStatement", StringComparison.Ordinal);

        private static TSqlFragment? GetPropertyFragment(TSqlFragment fragment, string propertyName) =>
            fragment.GetType().GetProperty(propertyName, BindingFlags.Public | BindingFlags.Instance)?.GetValue(fragment) as TSqlFragment;

        private static IEnumerable<TSqlFragment> GetPropertyFragments(TSqlFragment fragment, string propertyName)
        {
            var value = fragment.GetType().GetProperty(propertyName, BindingFlags.Public | BindingFlags.Instance)?.GetValue(fragment);
            if (value is TSqlFragment child)
            {
                yield return child;
                yield break;
            }
            if (value is not IEnumerable enumerable || value is string)
                yield break;
            foreach (var item in enumerable)
                if (item is TSqlFragment itemFragment)
                    yield return itemFragment;
        }

        private static IReadOnlyList<TSqlFragment> GetStatementList(TSqlFragment fragment, string propertyName)
        {
            var list = GetPropertyFragment(fragment, propertyName);
            return list is null ? [] : GetPropertyFragments(list, "Statements").ToArray();
        }

        private static TSqlFragment? FindFirstStatementList(TSqlFragment fragment)
        {
            var visited = new HashSet<TSqlFragment>(ReferenceEqualityComparer.Instance);
            var stack = new Stack<TSqlFragment>();
            foreach (var child in GetChildren(fragment).Reverse())
                stack.Push(child);

            while (stack.Count > 0)
            {
                var current = stack.Pop();
                if (!visited.Add(current))
                    continue;
                if (current.GetType().Name == "StatementList")
                    return current;
                foreach (var child in GetChildren(current).Reverse())
                    stack.Push(child);
            }
            return null;
        }

        private sealed record FlowFragment(string? EntryId, IReadOnlyList<FlowExit> Exits)
        {
            public static FlowFragment Empty { get; } = new(null, []);
        }

        private sealed record FlowExit(string NodeId, string? Label, string EdgeKind, string ExitType);
    }
}
