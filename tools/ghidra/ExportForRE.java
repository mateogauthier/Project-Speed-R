// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors
//
// Exports the analysed executable for the reverse-engineering loop (tools/re/).
// Output goes to the folder given as the first argument, which must be inside the gitignored
// re-workspace/. It is the original's code in decompiled form: never commit it.
//
//   strings.jsonl    every defined string, with the functions that reference it
//   functions.jsonl  every function: address, name, size, callers, callees, strings used
//   decomp/<addr>.c  the decompiler's C for each function (omitted with --no-decompile)
//
// Run through tools/ghidra/export.sh.
//@category SpeedR

import ghidra.app.decompiler.DecompInterface;
import ghidra.app.decompiler.DecompileOptions;
import ghidra.app.decompiler.DecompileResults;
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.address.AddressIterator;
import ghidra.program.model.listing.Data;
import ghidra.program.model.listing.Function;
import ghidra.program.model.symbol.Reference;
import ghidra.program.model.symbol.ReferenceManager;
import ghidra.program.util.DefinedStringIterator;

import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

public class ExportForRE extends GhidraScript {
	private static final int MAX_STRINGS_PER_FUNCTION = 60;
	private static final int MAX_STRING_LENGTH = 200;
	private static final int DECOMPILE_TIMEOUT_SECONDS = 60;

	@Override
	public void run() throws Exception {
		String[] args = getScriptArgs();
		if (args.length < 1 || !args[0].contains("re-workspace")) {
			throw new IllegalArgumentException("usage: ExportForRE <re-workspace/...> [--no-decompile]");
		}
		Path out = Paths.get(args[0]);
		boolean decompile = !(args.length > 1 && args[1].equals("--no-decompile"));
		Files.createDirectories(out.resolve("decomp"));
		ReferenceManager refs = currentProgram.getReferenceManager();

		Map<Address, String> strings = new HashMap<>();
		try (Writer w = Files.newBufferedWriter(out.resolve("strings.jsonl"), StandardCharsets.UTF_8)) {
			DefinedStringIterator it = DefinedStringIterator.forProgram(currentProgram);
			while (it.hasNext()) {
				Data d = it.next();
				Object value = d.getValue();
				if (!(value instanceof String)) {
					continue;
				}
				String s = (String) value;
				strings.put(d.getAddress(), s);
				Set<String> users = new TreeSet<>();
				for (Reference r : refs.getReferencesTo(d.getAddress())) {
					Function f = getFunctionContaining(r.getFromAddress());
					if (f != null) {
						users.add(f.getEntryPoint().toString());
					}
				}
				w.write("{\"addr\":\"" + d.getAddress() + "\",\"value\":" + json(s) + ",\"fns\":" +
					jsonList(users) + "}\n");
			}
		}
		println("strings: " + strings.size());

		DecompInterface decompiler = null;
		if (decompile) {
			decompiler = new DecompInterface();
			decompiler.setOptions(new DecompileOptions());
			decompiler.toggleCCode(true);
			decompiler.toggleSyntaxTree(false);
			decompiler.setSimplificationStyle("decompile");
			if (!decompiler.openProgram(currentProgram)) {
				throw new IllegalStateException("decompiler: " + decompiler.getLastMessage());
			}
		}

		int count = 0;
		int failed = 0;
		try (Writer w = Files.newBufferedWriter(out.resolve("functions.jsonl"), StandardCharsets.UTF_8)) {
			for (Function f : currentProgram.getFunctionManager().getFunctions(true)) {
				monitor.checkCancelled();
				String addr = f.getEntryPoint().toString();

				List<String> used = new ArrayList<>();
				AddressIterator sources = refs.getReferenceSourceIterator(f.getBody(), true);
				while (sources.hasNext() && used.size() < MAX_STRINGS_PER_FUNCTION) {
					for (Reference r : refs.getReferencesFrom(sources.next())) {
						String s = strings.get(r.getToAddress());
						if (s != null && !used.contains(s)) {
							used.add(s.length() > MAX_STRING_LENGTH ? s.substring(0, MAX_STRING_LENGTH) : s);
						}
					}
				}

				String decompFile = null;
				int lines = 0;
				if (decompiler != null && !f.isThunk() && !f.isExternal()) {
					DecompileResults res = decompiler.decompileFunction(f, DECOMPILE_TIMEOUT_SECONDS, monitor);
					if (res != null && res.decompileCompleted() && res.getDecompiledFunction() != null) {
						String c = res.getDecompiledFunction().getC();
						decompFile = "decomp/" + addr + ".c";
						Files.writeString(out.resolve(decompFile), c, StandardCharsets.UTF_8);
						lines = c.split("\n", -1).length;
					}
					else {
						failed++;
					}
				}

				w.write("{\"addr\":\"" + addr + "\",\"name\":" + json(f.getName()) +
					",\"size\":" + f.getBody().getNumAddresses() +
					",\"thunk\":" + f.isThunk() +
					",\"callers\":" + jsonList(entries(f.getCallingFunctions(monitor))) +
					",\"callees\":" + jsonList(entries(f.getCalledFunctions(monitor))) +
					",\"strings\":" + jsonList(used) +
					",\"decomp\":" + (decompFile == null ? "null" : json(decompFile)) +
					",\"lines\":" + lines + "}\n");
				count++;
				if (count % 1000 == 0) {
					println("functions: " + count + " (decompile failures: " + failed + ")");
				}
			}
		}
		finally {
			if (decompiler != null) {
				decompiler.dispose();
			}
		}
		println("functions: " + count + " (decompile failures: " + failed + ")");
	}

	private static Set<String> entries(Collection<Function> functions) {
		Set<String> result = new TreeSet<>();
		for (Function f : functions) {
			result.add(f.getEntryPoint().toString());
		}
		return result;
	}

	private static String jsonList(Collection<String> values) {
		StringBuilder sb = new StringBuilder("[");
		for (String v : values) {
			if (sb.length() > 1) {
				sb.append(',');
			}
			sb.append(json(v));
		}
		return sb.append(']').toString();
	}

	private static String json(String s) {
		StringBuilder sb = new StringBuilder("\"");
		for (char c : s.toCharArray()) {
			switch (c) {
				case '"' -> sb.append("\\\"");
				case '\\' -> sb.append("\\\\");
				case '\n' -> sb.append("\\n");
				case '\r' -> sb.append("\\r");
				case '\t' -> sb.append("\\t");
				default -> {
					if (c < 0x20) {
						sb.append(String.format("\\u%04x", (int) c));
					}
					else {
						sb.append(c);
					}
				}
			}
		}
		return sb.append('"').toString();
	}
}
