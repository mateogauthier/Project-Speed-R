// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors
//
// Finds the executable's virtual-method tables and turns their methods into functions.
//
// Virtual methods are only reached through their class's table, so the initial analysis misses
// many of them: nothing calls them directly. On this compiler a table is two zero words followed
// by pointers into the code (zero for a pure method), and constructors and destructors store the
// table's address in the object's first word, so every table is referenced from code.
//
// The script scans the initialised memory for such tables, creates a function at every method
// that isn't one yet (only where no function already covers the address), and writes
// <out>/vtables.jsonl: {"addr", "methods" (in slot order, "0" for an empty slot), "users"
// (functions that reference the table)}. It changes the project, so run it before the export:
//
//   tools/ghidra/export.sh vtables
//@category SpeedR

import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.Function;
import ghidra.program.model.listing.FunctionIterator;
import ghidra.program.model.mem.Memory;
import ghidra.program.model.mem.MemoryAccessException;
import ghidra.program.model.mem.MemoryBlock;
import ghidra.program.model.symbol.Reference;

import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

public class FindVtables extends GhidraScript {
	/** A table needs at least this many method slots to count. */
	private static final int MIN_METHODS = 2;
	/** Slack after the last known function start when deciding what is code. */
	private static final long CODE_TAIL = 0x1000;

	private long codeStart = Long.MAX_VALUE;
	private long codeEnd = 0;

	@Override
	public void run() throws Exception {
		String[] args = getScriptArgs();
		if (args.length < 1 || !args[0].contains("re-workspace")) {
			throw new IllegalArgumentException("usage: FindVtables <re-workspace/...>");
		}
		Path out = Paths.get(args[0]);
		Files.createDirectories(out);

		FunctionIterator fns = currentProgram.getFunctionManager().getFunctions(true);
		while (fns.hasNext()) {
			long a = fns.next().getEntryPoint().getOffset();
			codeStart = Math.min(codeStart, a);
			codeEnd = Math.max(codeEnd, a);
		}
		codeEnd += CODE_TAIL;

		Memory mem = currentProgram.getMemory();
		List<Address> tables = new ArrayList<>();
		for (MemoryBlock block : mem.getBlocks()) {
			if (!block.isInitialized()) {
				continue;
			}
			for (Address a = block.getStart(); a.add(12).compareTo(block.getEnd()) <= 0; a = a.add(4)) {
				if (looksLikeTable(mem, a)) {
					tables.add(a);
				}
			}
		}
		Set<Long> starts = new TreeSet<>();
		for (Address t : tables) {
			starts.add(t.getOffset());
		}

		int created = 0;
		int methods = 0;
		try (Writer w = Files.newBufferedWriter(out.resolve("vtables.jsonl"), StandardCharsets.UTF_8)) {
			for (Address t : tables) {
				List<String> slots = new ArrayList<>();
				Address a = t.add(8);
				while (!starts.contains(a.getOffset())) {
					long p = word(mem, a);
					if (p != 0 && !isCode(p)) {
						break;
					}
					slots.add(p == 0 ? "0" : String.format("%08x", p));
					a = a.add(4);
				}
				while (!slots.isEmpty() && slots.get(slots.size() - 1).equals("0")) {
					slots.remove(slots.size() - 1);
				}
				if (slots.size() < MIN_METHODS) {
					continue;
				}
				for (String s : slots) {
					if (s.equals("0")) {
						continue;
					}
					methods++;
					Address m = toAddr(Long.parseLong(s, 16));
					if (getFunctionContaining(m) == null && disassemble(m) && createFunction(m, null) != null) {
						created++;
					}
				}
				Set<String> users = new TreeSet<>();
				for (Reference r : getReferencesTo(t)) {
					Function f = getFunctionContaining(r.getFromAddress());
					if (f != null) {
						users.add(f.getEntryPoint().toString());
					}
				}
				w.write("{\"addr\":\"" + t + "\",\"methods\":" + jsonList(slots) + ",\"users\":" +
					jsonList(users) + "}\n");
			}
		}
		println("vtables: " + tables.size() + " candidates, " + methods + " method slots, " + created +
			" functions created");
	}

	/** Two zero words, then a pointer into the code, at an address that code refers to. */
	private boolean looksLikeTable(Memory mem, Address a) {
		if (word(mem, a) != 0 || word(mem, a.add(4)) != 0 || !isCode(word(mem, a.add(8)))) {
			return false;
		}
		if (getFunctionContaining(a) != null) {
			return false;
		}
		for (Reference r : getReferencesTo(a)) {
			if (getFunctionContaining(r.getFromAddress()) != null) {
				return true;
			}
		}
		return false;
	}

	private boolean isCode(long p) {
		return p >= codeStart && p < codeEnd && p % 4 == 0;
	}

	private long word(Memory mem, Address a) {
		try {
			return mem.getInt(a) & 0xffffffffL;
		} catch (MemoryAccessException e) {
			return -1;
		}
	}

	private static String jsonList(List<String> items) {
		return items.isEmpty() ? "[]" : "[\"" + String.join("\",\"", items) + "\"]";
	}

	private static String jsonList(Set<String> items) {
		return items.isEmpty() ? "[]" : "[\"" + String.join("\",\"", items) + "\"]";
	}
}
