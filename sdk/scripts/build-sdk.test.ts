import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Regression coverage for https://github.com/cline/cline/issues/16051.
 *
 * SDK packages resolve each other through compiled `dist/` exports, so
 * `build:sdk` must build workspace dependencies before their dependents.
 * A single `-F './sdk/packages/*'` filter runs every package concurrently and
 * races on a cold `dist/`, so this suite asserts the root `build:sdk` script
 * declares an explicit, complete topological build order.
 */

const repoRoot = path.join(import.meta.dir, "..", "..");
const packagesRoot = path.join(repoRoot, "sdk", "packages");
const pluginRuntimeEntry = "sdk/packages/core/build-plugin-runtime.mts";

type WorkspacePackage = {
	name: string;
	internalDependencies: string[];
};

/**
 * A sibling's `dist/*.d.ts` can be needed during `tsc` even when it is only a
 * dev/peer dependency, so every dependency section participates in the order.
 */
const DEPENDENCY_SECTIONS = [
	"dependencies",
	"devDependencies",
	"peerDependencies",
	"optionalDependencies",
] as const;

type BuildStage = {
	command: string;
	/** Package filters (`-F`) declared by this step. */
	packages: string[];
	/** The script this step runs, e.g. `build`. */
	script: string;
};

async function readJson<T>(file: string): Promise<T> {
	return JSON.parse(await readFile(file, "utf8")) as T;
}

async function readWorkspacePackages(): Promise<Map<string, WorkspacePackage>> {
	const entries = await readdir(packagesRoot, { withFileTypes: true });
	const packages = new Map<string, WorkspacePackage>();

	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const manifest = await readJson<{
			name?: string;
			dependencies?: Record<string, string>;
			devDependencies?: Record<string, string>;
			peerDependencies?: Record<string, string>;
			optionalDependencies?: Record<string, string>;
		}>(path.join(packagesRoot, entry.name, "package.json"));
		if (!manifest.name) continue;

		const internalDependencies = [
			...new Set(
				DEPENDENCY_SECTIONS.flatMap((section) =>
					Object.entries(manifest[section] ?? {})
						.filter(
							([dependency, specifier]) =>
								specifier.startsWith("workspace:") &&
								dependency.startsWith("@cline/"),
						)
						.map(([dependency]) => dependency),
				),
			),
		].sort();

		packages.set(manifest.name, {
			name: manifest.name,
			internalDependencies,
		});
	}

	return packages;
}

async function readBuildSdkScript(): Promise<string> {
	const manifest = await readJson<{ scripts?: Record<string, string> }>(
		path.join(repoRoot, "package.json"),
	);
	const script = manifest.scripts?.["build:sdk"];
	if (!script)
		throw new Error("Root package.json is missing the build:sdk script");
	return script;
}

/** Splits `build:sdk` into its `&&`-chained steps. */
function parseBuildStages(script: string): BuildStage[] {
	return script.split("&&").map((raw) => {
		const command = raw.trim();
		const tokens = command.split(/\s+/).filter(Boolean);
		const packages: string[] = [];

		for (let index = 0; index < tokens.length; index += 1) {
			if (tokens[index] !== "-F" && tokens[index] !== "--filter") continue;
			const filter = tokens[index + 1];
			if (!filter) {
				throw new Error(
					`Missing -F filter value in build:sdk step: ${command}`,
				);
			}
			packages.push(filter);
			index += 1;
		}

		return { command, packages, script: tokens.at(-1) ?? "" };
	});
}

const packages = await readWorkspacePackages();
const stages = parseBuildStages(await readBuildSdkScript());
const packageStages = stages.filter((stage) => stage.packages.length > 0);
const stageOf = new Map<string, number>();
for (const [index, stage] of stages.entries()) {
	for (const name of stage.packages) stageOf.set(name, index);
}

describe("build:sdk", () => {
	test("builds every sdk package exactly once via its build script", () => {
		const violations: string[] = [];
		const seen = new Set<string>();

		for (const stage of packageStages) {
			if (stage.script !== "build") {
				violations.push(`${stage.command} does not run the build script`);
			}
			for (const filter of stage.packages) {
				// A glob (or any other filter that is not a workspace package name)
				// cannot express dependency order, so packages are named explicitly.
				if (!packages.has(filter)) {
					violations.push(`${filter} is not a package under sdk/packages/`);
				}
				if (seen.has(filter)) {
					violations.push(`${filter} is built more than once`);
				}
				seen.add(filter);
			}
		}

		for (const name of packages.keys()) {
			if (!seen.has(name)) violations.push(`${name} is never built`);
		}

		expect(violations).toEqual([]);
	});

	test("builds workspace dependencies before the packages that depend on them", () => {
		const violations: string[] = [];

		for (const pkg of packages.values()) {
			const dependentStage = stageOf.get(pkg.name);
			if (dependentStage === undefined) {
				violations.push(`${pkg.name} is never built`);
				continue;
			}

			for (const dependency of pkg.internalDependencies) {
				const dependencyStage = stageOf.get(dependency);
				if (dependencyStage === undefined) {
					violations.push(
						`${pkg.name} depends on ${dependency}, which is never built`,
					);
					continue;
				}
				// Stages run concurrently, so a dependency in the same stage races.
				if (dependencyStage >= dependentStage) {
					violations.push(
						`${pkg.name} (stage ${dependentStage}) must build after ${dependency} (stage ${dependencyStage})`,
					);
				}
			}
		}

		expect(violations).toEqual([]);
	});

	test("builds the plugin runtime after @cline/core", () => {
		const runtimeStage = stages.findIndex((stage) =>
			stage.command.endsWith(pluginRuntimeEntry),
		);
		const coreStage = stageOf.get("@cline/core");

		expect(runtimeStage).toBe(stages.length - 1);
		expect(coreStage).toBeDefined();
		expect(coreStage ?? Number.POSITIVE_INFINITY).toBeLessThan(runtimeStage);
	});
});
