window.__ModuleLoader__.load({
	id: "@yf-river/dsh-pinned-sessions",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		let react = require("react");
		let _deepseek_ai_dsh_client_store = require("@deepseek-ai/dsh-client-store");
		let _deepseek_ai_cordis = require("@deepseek-ai/cordis");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region lib/types/client/session-actions/SessionMenu.js
		/** Legacy external Session contributions shared by the row, header, and More trigger. */
		/** @param props - captured Session and the existing extension position. @returns legacy component contributions. */
		function SessionMenu({ target, dismiss, renderSlot }) {
			const hookContext = (0, react.useMemo)(() => [true, (open) => {
				if (!open) dismiss();
			}], [dismiss]);
			if (target.kind !== "session") return null;
			return renderSlot("sidebar.workspaces.session.menu.item", target.value, { hookContext });
		}
		//#endregion
		//#region lib/types/client/contract/slots.js
		/**
		* Bind the row's render occurrence into the entries' `useMenuOpenState` hook:
		* the owner supplies its open-state pair as the occurrence's `hookContext`,
		* and the hook hands that pair back.
		* @param _standard - framework standard props (unused).
		* @param state - the menu's open-state pair from the render occurrence.
		* @returns the hook the entry calls.
		*/
		const menuOpenStateFactory = (_standard, state) => () => state;
		//#endregion
		//#region lib/types/client/shortcuts.js
		/**
		* Create the private browser request source shared by commands and controls.
		* @returns observable state and its complete mutation callbacks.
		*/
		function createWorkspaceShortcutControls() {
			const state = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)({
				searchRequest: 0,
				addRequested: false,
				directoryBusy: false,
				renameTarget: null
			});
			return {
				state,
				search: () => {
					state.set({
						...state.getSnapshot(),
						searchRequest: state.getSnapshot().searchRequest + 1
					});
				},
				add: () => {
					state.set(state.getSnapshot().directoryBusy ? state.getSnapshot() : {
						...state.getSnapshot(),
						addRequested: true
					});
				},
				closeAdd: () => {
					state.set({
						...state.getSnapshot(),
						addRequested: false
					});
				},
				directoryBusy: (busy) => {
					state.set({
						...state.getSnapshot(),
						directoryBusy: busy
					});
				},
				rename: (sessionId, currentTitle) => {
					state.set({
						...state.getSnapshot(),
						renameTarget: {
							sessionId,
							currentTitle
						}
					});
				},
				closeRename: () => {
					state.set({
						...state.getSnapshot(),
						renameTarget: null
					});
				}
			};
		}
		/**
		* Register navigation commands against the existing workspace owner.
		* Rename requires a nonblank main Conversation with no modal other than the navigation drawer obscuring it.
		* @param ctx - plugin context with the shortcut, locale, and model services.
		* @param navigation - session creation and forking from the pointer controls' navigation service.
		* @param controls - browser-owned opening requests.
		* @param archiveSession - shared archive action, including running-work confirmation and notices.
		* @param reportForkFailure - publish a classified failure through the frame-wide notice channel.
		*/
		function installWorkspaceShortcuts(ctx, navigation, controls, archiveSession, reportForkFailure) {
			const t = ctx.locale.bind("workspace");
			const current = () => Object.values(ctx.sessions.list.getSnapshot().byId).find((row) => (row.retainedBy.mainView ?? 0) > 0);
			const addReason = () => ctx.slots.entries("sidebar.workspaces.directoryFlow").length === 0 ? t("shortcut.noPicker") : controls.state.getSnapshot().directoryBusy ? t("shortcut.directoryBusy") : null;
			const register = (id, label, aliases, code, modifiers, webModifiers, resolve) => {
				ctx.effect(() => ctx.shortcuts.register({
					id,
					label,
					aliases,
					defaults: {
						"desktop:macos": {
							code,
							modifiers
						},
						"desktop:windows": {
							code,
							modifiers
						},
						"desktop:linux": {
							code,
							modifiers
						},
						"web:macos": {
							code,
							modifiers: webModifiers
						},
						"web:windows": {
							code,
							modifiers: webModifiers
						}
					},
					regions: ["page", "editable"],
					modals: ["sidebar"],
					resolve
				}), `ui-workspace: ${id}`);
			};
			register("session.new", () => t("session.new"), ["new session", "new chat"], "KeyN", ["primary"], ["primary", "alt"], () => ({
				status: "handled",
				run: () => {
					navigation.startSession();
				}
			}));
			register("session.search", () => t("search.sessions.aria"), ["search sessions"], "KeyK", ["primary"], ["primary", "alt"], () => ({
				status: "handled",
				run: controls.search
			}));
			register("workspace.add", () => t("workspace.add"), ["add workspace", "open folder"], "KeyO", ["primary"], ["primary", "alt"], () => {
				const reason = addReason();
				return reason === null ? {
					status: "handled",
					run: controls.add
				} : {
					status: "blocked",
					reason
				};
			});
			register("session.rename", () => t("rename.session.title"), ["rename session"], "KeyG", ["primary", "alt"], ["primary", "alt"], (context) => {
				const target = current();
				return target === void 0 || target.blank || context.modal !== null && context.modal !== "sidebar" || ctx.layout.panelInfo.getSnapshot().activePanelId !== null ? {
					status: "blocked",
					reason: t("shortcut.noSession")
				} : {
					status: "handled",
					run: () => {
						controls.rename(target.id, target.title?.trim() ?? "");
					}
				};
			});
			register("session.fork", () => t("menu.fork"), ["fork session"], "KeyF", ["primary", "alt"], ["primary", "shift"], () => {
				const target = current();
				if (target === void 0) return {
					status: "blocked",
					reason: t("shortcut.noSession")
				};
				if (target.blank) return {
					status: "blocked",
					reason: t("shortcut.noCompletedTurn")
				};
				return {
					status: "handled",
					run: () => {
						navigation.forkSession(target.id).catch((error) => {
							const unavailable = error instanceof Error && error.name === "SessionForkError" && error.rpcError.code === "session/fork-unavailable";
							reportForkFailure(unavailable ? "unavailable" : "failed");
							if (!unavailable) console.warn("session fork rejected:", error);
						});
					}
				};
			});
			register("session.archive", () => t("menu.archiveSession"), ["archive session"], "KeyA", ["primary", "shift"], ["primary", "alt"], () => {
				const target = current();
				return target === void 0 ? {
					status: "blocked",
					reason: t("shortcut.noSession")
				} : {
					status: "handled",
					run: () => {
						archiveSession(target.id);
					}
				};
			});
		}
		//#endregion
		//#region ../../util/values/src/partial-json.ts
		/**
		* Lazily scanned view of one JSON object's top-level fields, built from text
		* that may still be streaming or from an already parsed object. Nothing is
		* scanned until a reader asks; the view remembers every question it answered
		* and reports changed answers when the owner refreshes for publication.
		* Used for model tool-call arguments: a row reads the fields it
		* cares about at whatever granularity it displays, at every stage of the call.
		* @module @deepseek-ai/dsh-util-values/src/partial-json
		*/
		const SIMPLE_ESCAPES = {
			"\"": "\"",
			"\\": "\\",
			"/": "/",
			b: "\b",
			f: "\f",
			n: "\n",
			r: "\r",
			t: "	"
		};
		const CONTENT_ESCAPE = /[\\\u0000-\u001f]/u;
		function isWhitespace(c) {
			return c === " " || c === "\n" || c === "\r" || c === "	";
		}
		function isHex(c) {
			return c >= "0" && c <= "9" || c >= "a" && c <= "f" || c >= "A" && c <= "F";
		}
		(class PartialArguments {
			/** The view of a call with no arguments available. */
			static EMPTY = PartialArguments.fromObject({});
			/**
			* View finished argument text without scanning it until a reader asks.
			* @param text - the complete argument JSON text.
			* @returns a sealed view.
			*/
			static fromText(text) {
				const view = new PartialArguments();
				view.append(text);
				view.sealed = true;
				return view;
			}
			/**
			* View an already parsed argument payload, such as a PTC dispatch object.
			* @param value - the parsed argument value.
			* @returns a sealed view; a non-object payload has no fields.
			*/
			static fromObject(value) {
				const view = new PartialArguments();
				view.object = typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
				view.sealed = true;
				return view;
			}
			/**
			* The source: text so far or a parsed object, plus whether it can still grow.
			* These are the only enumerable fields, so two views over the same source
			* compare equal structurally however far each has been read.
			*/
			chunks = [];
			object;
			sealed = false;
			#ends = [];
			#size = 0;
			#consumed = 0;
			#mode = "root";
			#escape = false;
			#keyStart = 0;
			#keyEscaped = false;
			#key = "";
			#current = null;
			#nestedEnds = [];
			#nestedInString = false;
			#invalidAt;
			#invalidValue = false;
			#entries = /* @__PURE__ */ new Map();
			#order = [];
			#reads = /* @__PURE__ */ new Map();
			/** Whether this view rejects further appends; does not scan text or register reads. */
			get isSealed() {
				return this.sealed;
			}
			/** Whether indexing or a content read found invalid JSON; unread value contents are not validated. */
			get invalid() {
				this.scan();
				return this.#mode === "invalid" || this.#invalidValue;
			}
			/**
			* Retain streamed argument text without scanning or comparing observed answers.
			* @param fragment - the text following every fragment appended before.
			*/
			append(fragment) {
				if (this.sealed) throw new Error("PartialArguments: cannot append to a sealed view");
				if (fragment.length === 0) return;
				this.chunks.push(fragment);
				this.#size += fragment.length;
				this.#ends.push(this.#size);
			}
			/**
			* Reconcile a streamed prefix with authoritative complete text without joining the fragments.
			* @param text - the final argument text, which replaces missing or conflicting deltas.
			* @returns this view sealed with its caches retained when every character matches; otherwise a new sealed view.
			*/
			settle(text) {
				if (this.object !== void 0 || text.length !== this.#size) return PartialArguments.fromText(text);
				let offset = 0;
				for (const chunk of this.chunks) {
					if (!text.startsWith(chunk, offset)) return PartialArguments.fromText(text);
					offset += chunk.length;
				}
				this.chunks = text.length === 0 ? [] : [text];
				this.#ends = text.length === 0 ? [] : [text.length];
				this.sealed = true;
				return this;
			}
			/**
			* Compare observed answers and advance their publication baseline. Unread views remain unscanned.
			* @returns whether any observed answer changed since its first read or the preceding refresh.
			*/
			refresh() {
				if (this.#reads.size === 0) return false;
				this.scan();
				let changed = false;
				let completions = false;
				for (const read of this.#reads.values()) {
					if (read.completion) {
						completions = true;
						continue;
					}
					changed = this.refreshRead(read) || changed;
				}
				if (completions) {
					for (const read of this.#reads.values()) if (read.completion) changed = this.refreshRead(read) || changed;
				}
				if (this.sealed) this.#reads.clear();
				return changed;
			}
			refreshRead(read) {
				const now = read.answer();
				if (Object.is(now, read.last)) return false;
				read.last = now;
				return true;
			}
			/**
			* Check whether no further fields can arrive.
			* @returns whether the outer object closed, indexing failed, or the view is sealed; unread values are not validated.
			*/
			closed() {
				return this.remember("closed", "", () => this.closedNow());
			}
			/**
			* List discovered fields in first-appearance order.
			* @returns top-level keys seen so far, in first-appearance order.
			*/
			keys() {
				return this.remember("keys", "", () => this.keysNow(), (keys) => keys.length);
			}
			/**
			* Check whether a top-level field has appeared.
			* @param key - argument name.
			* @returns whether the field has appeared (a string opened or another value began).
			*/
			has(key) {
				return this.remember("has", key, () => this.hasNow(key));
			}
			/**
			* Check whether a field's closing delimiter has arrived, without validating its contents.
			* @param key - argument name.
			* @returns whether its delimiter arrived and no content reader has reported an error for this value.
			*/
			complete(key) {
				return this.remember("complete", key, () => this.completeNow(key));
			}
			/**
			* Read string length without materializing its text.
			* @param key - argument name.
			* @param options - change granularity for a streaming string.
			* @returns decoded UTF-16 length of the string field so far; undefined when absent or not a string.
			*/
			stringLength(key, options) {
				const step = Math.max(1, Math.floor(options?.step ?? 1));
				const offset = options?.offset ?? 0;
				return this.remember(`length:${step}:${offset}`, key, () => this.lengthNow(key), (length) => length === void 0 ? void 0 : Math.ceil((length + offset) / step));
			}
			/**
			* Check a string against a decoded UTF-16 length limit without materializing it.
			* @param key - argument name.
			* @param maxLength - decoded UTF-16 limit, floored to at least zero.
			* @returns whether the string is longer than the limit; false when absent or not a string.
			*/
			stringExceeds(key, maxLength) {
				const limit = Math.max(0, Math.floor(maxLength));
				return this.remember(`exceeds:${limit}`, key, () => (this.lengthNow(key, limit + 1) ?? 0) > limit);
			}
			/**
			* Read a decoded string, including a streaming prefix.
			* @param key - argument name.
			* @returns the string field's decoded text so far; undefined when absent or not a string.
			*/
			text(key) {
				return this.remember("text", key, () => this.textNow(key));
			}
			/**
			* Read at most the first decoded UTF-16 units of a string.
			* @param key - argument name.
			* @param maxLength - maximum decoded UTF-16 length, floored to at least one.
			* @returns the bounded string prefix; undefined when absent or not a string.
			*/
			textPrefix(key, maxLength) {
				const limit = Math.max(1, Math.floor(maxLength));
				return this.remember(`prefix:${limit}`, key, () => this.textPrefixNow(key, limit));
			}
			/**
			* Read a completed non-string argument.
			* @param key - argument name.
			* @returns the parsed non-string value once it closed; undefined while open, absent, or a string.
			*/
			value(key) {
				return this.remember("value", key, () => this.valueNow(key));
			}
			/** Answer a question and, on a streaming view, remember it for change detection. */
			remember(kind, key, read, comparison) {
				this.scan();
				const result = read();
				if (!this.sealed) {
					const id = `${kind}/${key}`;
					if (!this.#reads.has(id)) this.#reads.set(id, {
						completion: kind === "complete",
						answer: comparison === void 0 ? read : () => comparison(read()),
						last: comparison === void 0 ? result : comparison(result)
					});
				}
				return result;
			}
			closedNow() {
				return this.sealed || this.#mode === "closed" || this.#mode === "invalid";
			}
			keysNow() {
				return this.object === void 0 ? this.#order : Object.keys(this.object);
			}
			hasNow(key) {
				return this.object === void 0 ? this.#entries.has(key) : Object.hasOwn(this.object, key);
			}
			completeNow(key) {
				if (this.object !== void 0) return Object.hasOwn(this.object, key);
				const entry = this.#entries.get(key);
				return entry !== void 0 && entry.end >= 0 && (entry.kind === "string" ? entry.invalidAt === void 0 : !entry.invalid);
			}
			lengthNow(key, limit = Number.POSITIVE_INFINITY) {
				if (this.object !== void 0) {
					const field = Object.hasOwn(this.object, key) ? this.object[key] : void 0;
					return typeof field === "string" ? field.length : void 0;
				}
				const entry = this.#entries.get(key);
				if (entry?.kind !== "string") return void 0;
				if (entry.text !== void 0 && entry.text.at === entry.end) return entry.text.length;
				const read = entry.length ??= {
					at: entry.start,
					length: 0,
					text: ""
				};
				this.readString(entry, read, limit, false);
				return read.length;
			}
			textNow(key) {
				if (this.object !== void 0) {
					const field = Object.hasOwn(this.object, key) ? this.object[key] : void 0;
					return typeof field === "string" ? field : void 0;
				}
				const entry = this.#entries.get(key);
				if (entry?.kind !== "string") return void 0;
				if (entry.text === void 0 && entry.end >= 0 && entry.needsDecoding && entry.invalidAt === void 0) {
					let text;
					try {
						text = JSON.parse(`"${this.slice(entry.start, entry.end)}"`);
					} catch (_error) {}
					if (text !== void 0) entry.text = {
						at: entry.end,
						length: text.length,
						text
					};
				}
				const read = entry.text ??= {
					at: entry.start,
					length: 0,
					text: ""
				};
				this.readString(entry, read, Number.POSITIVE_INFINITY, true);
				return read.text;
			}
			textPrefixNow(key, maxLength) {
				if (this.object !== void 0) {
					const field = Object.hasOwn(this.object, key) ? this.object[key] : void 0;
					return typeof field === "string" ? field.slice(0, maxLength) : void 0;
				}
				const entry = this.#entries.get(key);
				if (entry?.kind !== "string") return void 0;
				const prefixes = entry.prefixes ??= /* @__PURE__ */ new Map();
				let read = prefixes.get(maxLength);
				if (read === void 0) {
					read = {
						at: entry.start,
						length: 0,
						text: ""
					};
					prefixes.set(maxLength, read);
				}
				this.readString(entry, read, maxLength, true);
				return read.text;
			}
			valueNow(key) {
				if (this.object !== void 0) {
					if (!Object.hasOwn(this.object, key)) return void 0;
					const field = this.object[key];
					return typeof field === "string" ? void 0 : field;
				}
				const entry = this.#entries.get(key);
				if (entry?.kind !== "value" || entry.end < 0 || entry.invalid) return void 0;
				if (entry.parsed === void 0) try {
					entry.parsed = JSON.parse(this.slice(entry.start, entry.end));
				} catch (_error) {
					entry.invalid = true;
					this.#invalidValue = true;
				}
				return entry.parsed;
			}
			chunkAt(at) {
				let low = 0;
				let high = this.#ends.length;
				while (low < high) {
					const mid = low + high >>> 1;
					if (this.#ends[mid] <= at) low = mid + 1;
					else high = mid;
				}
				return low;
			}
			/** Materialize only a requested range, never the cumulative source. */
			slice(start, end) {
				if (start >= end) return "";
				const first = this.chunkAt(start);
				const last = this.chunkAt(end - 1);
				const base = first === 0 ? 0 : this.#ends[first - 1];
				if (first === last) return this.chunks[first].slice(start - base, end - base);
				const parts = [this.chunks[first].slice(start - base)];
				for (let i = first + 1; i < last; i++) parts.push(this.chunks[i]);
				parts.push(this.chunks[last].slice(0, end - this.#ends[last - 1]));
				return parts.join("");
			}
			readString(entry, read, limit, materialize) {
				const end = Math.min(entry.end < 0 ? this.#consumed : entry.end, entry.invalidAt ?? Number.POSITIVE_INFINITY, this.#invalidAt ?? Number.POSITIVE_INFINITY);
				if (!entry.needsDecoding) {
					const length = Math.min(end - read.at, limit - read.length);
					if (length <= 0) return;
					if (materialize) read.text += this.slice(read.at, read.at + length);
					read.at += length;
					read.length += length;
					return;
				}
				let chunkIndex = this.chunkAt(read.at);
				while (read.at < end && read.length < limit) {
					const base = chunkIndex === 0 ? 0 : this.#ends[chunkIndex - 1];
					const chunk = this.chunks[chunkIndex];
					const remaining = chunk.slice(read.at - base, Math.min(chunk.length, end - base));
					const boundary = remaining.search(CONTENT_ESCAPE);
					const length = Math.min(boundary < 0 ? remaining.length : boundary, limit - read.length);
					if (length > 0) {
						if (materialize) read.text += remaining.slice(0, length);
						read.at += length;
						read.length += length;
						if (read.at === base + chunk.length) chunkIndex++;
						continue;
					}
					const type = remaining.length > 1 ? remaining[1] : read.at + 1 < end ? this.chunks[chunkIndex + 1][0] : void 0;
					let decoded;
					let width = 2;
					if (remaining[0] === "\\" && type === void 0 && entry.end < 0) return;
					if (remaining[0] === "\\" && type === "u") {
						const hex = this.slice(read.at + 2, Math.min(end, read.at + 6));
						let valid = true;
						for (let i = 0; i < hex.length; i++) if (!isHex(hex[i])) valid = false;
						if (valid) {
							if (hex.length < 4 && entry.end < 0) return;
							if (hex.length === 4) decoded = String.fromCharCode(Number.parseInt(hex, 16));
						}
						width = 6;
					} else if (remaining[0] === "\\" && type !== void 0) decoded = SIMPLE_ESCAPES[type];
					if (decoded === void 0) {
						entry.invalidAt = read.at;
						this.#invalidValue = true;
						return;
					}
					if (materialize) read.text += decoded;
					read.length++;
					read.at += width;
					while (chunkIndex < this.chunks.length && read.at >= this.#ends[chunkIndex]) chunkIndex++;
				}
			}
			/** Locate new field ranges without decoding or parsing their contents. */
			scan() {
				if (this.object !== void 0 || this.#consumed === this.#size) return;
				for (let i = this.chunkAt(this.#consumed); i < this.chunks.length && this.#invalidAt === void 0; i++) {
					const pending = this.chunks[i];
					const base = i === 0 ? 0 : this.#ends[i - 1];
					for (let index = this.#consumed - base; index < pending.length && this.#mode !== "invalid"; index++) {
						if (this.#mode === "string" || this.#mode === "nested" && this.#nestedInString) {
							const end = this.stringBoundary(pending, index);
							this.#consumed += end - index;
							index = end;
							if (index === pending.length) break;
						}
						this.step(pending[index], this.#consumed);
						this.#consumed++;
					}
				}
			}
			/** Only raw quotes and their preceding backslash runs can terminate a string. */
			stringBoundary(fragment, start) {
				let at = start;
				while (true) {
					const quote = fragment.indexOf("\"", at);
					const end = quote < 0 ? fragment.length : quote;
					if (this.#mode === "string") {
						const entry = this.#current;
						if (!entry.needsDecoding && CONTENT_ESCAPE.test(fragment.slice(at, end))) entry.needsDecoding = true;
					}
					let slashStart = end;
					while (slashStart > at && fragment[slashStart - 1] === "\\") slashStart--;
					const escaped = (end - slashStart) % 2 === 1 !== (slashStart === at && this.#escape);
					this.#escape = quote < 0 && escaped;
					if (quote < 0 || !escaped) return end;
					at = quote + 1;
				}
			}
			step(c, at) {
				switch (this.#mode) {
					case "root":
						if (isWhitespace(c)) return;
						if (c === "{") {
							this.#mode = "key-or-end";
							return;
						}
						this.fail();
						return;
					case "key-or-end":
						if (isWhitespace(c)) return;
						if (c === "}") {
							this.#mode = "closed";
							return;
						}
						if (c === "\"") {
							this.beginKey(at);
							return;
						}
						this.fail();
						return;
					case "key-only":
						if (isWhitespace(c)) return;
						if (c === "\"") {
							this.beginKey(at);
							return;
						}
						this.fail();
						return;
					case "key":
						this.stepKey(c, at);
						return;
					case "colon":
						if (isWhitespace(c)) return;
						if (c === ":") {
							this.#mode = "value";
							return;
						}
						this.fail();
						return;
					case "value":
						this.beginValue(c, at);
						return;
					case "string": {
						const entry = this.#current;
						entry.end = at;
						this.#current = null;
						this.#mode = "comma-or-end";
						return;
					}
					case "scalar":
						this.stepScalar(c, at);
						return;
					case "nested":
						this.stepNested(c, at);
						return;
					case "comma-or-end":
						if (isWhitespace(c)) return;
						if (c === ",") {
							this.#mode = "key-only";
							return;
						}
						if (c === "}") {
							this.#mode = "closed";
							return;
						}
						this.fail();
						return;
					case "closed":
						if (isWhitespace(c)) return;
						this.fail();
						return;
					/* v8 ignore next 2 -- scan() stops stepping once the view is invalid. */
					case "invalid": return;
					/* v8 ignore next 2 -- Every scanner mode has a handler above. */
					default: assertNever$1(this.#mode);
				}
			}
			fail() {
				this.#invalidAt = this.#consumed;
				this.#mode = "invalid";
				this.#current = null;
			}
			beginKey(at) {
				this.#mode = "key";
				this.#keyStart = at + 1;
				this.#keyEscaped = false;
				this.#escape = false;
			}
			stepKey(c, at) {
				if (c < " ") {
					this.fail();
					return;
				}
				if (this.#escape) {
					this.#escape = false;
					return;
				}
				if (c === "\\") {
					this.#escape = true;
					this.#keyEscaped = true;
					return;
				}
				if (c !== "\"") return;
				const raw = this.slice(this.#keyStart, at);
				if (this.#keyEscaped) try {
					this.#key = JSON.parse(`"${raw}"`);
				} catch (_error) {
					this.fail();
					return;
				}
				else this.#key = raw;
				this.#mode = "colon";
			}
			open(entry) {
				if (!this.#entries.has(this.#key)) this.#order.push(this.#key);
				this.#entries.set(this.#key, entry);
				this.#current = entry;
			}
			beginValue(c, at) {
				if (isWhitespace(c)) return;
				if (c === "\"") {
					this.open({
						kind: "string",
						start: at + 1,
						end: -1,
						needsDecoding: false,
						invalidAt: void 0,
						length: void 0,
						text: void 0,
						prefixes: void 0
					});
					this.#escape = false;
					this.#mode = "string";
					return;
				}
				if (c === "}" || c === "," || c === ":" || c === "]") {
					this.fail();
					return;
				}
				this.open({
					kind: "value",
					start: at,
					end: -1,
					parsed: void 0,
					invalid: false
				});
				if (c === "{" || c === "[") {
					this.#mode = "nested";
					this.#nestedEnds = [c === "{" ? "}" : "]"];
					this.#nestedInString = false;
					this.#escape = false;
					return;
				}
				this.#mode = "scalar";
			}
			stepScalar(c, at) {
				if (c !== "," && c !== "}" && !isWhitespace(c)) return;
				this.closeValue(at);
				this.#mode = c === "," ? "key-only" : c === "}" ? "closed" : "comma-or-end";
			}
			stepNested(c, at) {
				if (this.#nestedInString) {
					this.#nestedInString = false;
					return;
				}
				if (c === "\"") {
					this.#nestedInString = true;
					return;
				}
				if (c === "{" || c === "[") {
					this.#nestedEnds.push(c === "{" ? "}" : "]");
					return;
				}
				if (c === "}" || c === "]") {
					if (this.#nestedEnds.pop() !== c) {
						this.fail();
						return;
					}
					if (this.#nestedEnds.length === 0) {
						this.closeValue(at + 1);
						this.#mode = "comma-or-end";
					}
				}
			}
			closeValue(end) {
				const entry = this.#current;
				entry.end = end;
				this.#current = null;
			}
		});
		//#endregion
		//#region ../../util/values/src/index.ts
		/**
		* Mark an unreachable closed-union branch.
		* @param value - impossible value; an unhandled typed variant fails at the call site.
		* @param context - optional switch-site label included in the failure message.
		* @returns never; a runtime value that escaped its type always throws.
		*/
		function assertNever$1(value, context) {
			const rendered = JSON.stringify(value) ?? String(value);
			throw new Error(`unreachable variant${context ? ` in ${context}` : ""}: ${rendered}`);
		}
		//#endregion
		//#region ../../util/workspace-path/src/index.ts
		/** Whether a path uses a Windows drive or UNC prefix. */
		function isWindowsStylePath(value) {
			return /^[A-Za-z]:[/\\]/.test(value) || value.startsWith("\\\\");
		}
		/**
		* Abbreviate a POSIX home directory for display.
		* @param path - Absolute or already-short display path.
		* @param home - Host account home; absent skips abbreviation.
		* @returns `~` or `~/…` for the POSIX home and its descendants, otherwise `path`.
		*/
		function abbreviateHomePath(path, home) {
			if (home === void 0 || home === "") return path;
			if (isWindowsStylePath(path) || isWindowsStylePath(home)) return path;
			const root = home.replace(/\/+$/, "");
			if (root === "" || root === "/") return path;
			if (path.replace(/\/+$/, "") === root) return "~";
			if (path.startsWith(`${root}/`)) return `~${path.slice(root.length)}`;
			return path;
		}
		/**
		* Read the final non-empty segment of a Workspace path for display.
		* Workspace-label surfaces use this helper instead of deriving another basename.
		* @param path - Workspace directory path using POSIX or Windows separators.
		* @returns the final segment, or an empty string for a separator-only path.
		*/
		function workspaceTitleOf(path) {
			const trimmed = path.replace(/[/\\]+$/, "");
			const separator = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
			return trimmed.slice(separator + 1);
		}
		/**
		* Resolve the Workspace browser group that owns one Session.
		* @param workspaces - authoritative Workspace membership.
		* @param sessionId - Session whose browser group is required.
		* @returns owning Workspace id, or {@link UNGROUPED_KEY} when no Workspace accounts for it.
		*/
		function owningGroupKey(workspaces, sessionId) {
			return workspaces.find((workspace) => workspace.sessionIds.includes(sessionId))?.workspaceId ?? "";
		}
		function mainSessionId(list) {
			return Object.values(list.byId).find((session) => (session.retainedBy.mainView ?? 0) > 0)?.id;
		}
		/**
		* Directory display label: basename of the path (both separators accepted).
		* Ungrouped-bucket fallback for surfaces without a workspace title.
		* @param cwd - directory path, or undefined for the ungrouped bucket.
		* @returns basename, the raw cwd when it has no basename, or an empty ungrouped marker.
		*/
		function workspaceLabel(cwd) {
			if (cwd === void 0 || cwd === "") return "";
			const base = workspaceTitleOf(cwd);
			return base !== "" ? base : cwd;
		}
		/**
		* Project known account members by current Session recency.
		* @param sessionIds - authoritative account membership.
		* @param summaries - current Session summaries; members without a summary are omitted until it arrives.
		* @returns known members newest first, with Session identity as the deterministic tie-break.
		*/
		/**
		* Newest activity first; Session id breaks ties so the order is stable.
		*
		* `updatedAt` is the Host's durable message time — the same field the shipped
		* list ranks by — so a Workspace ordered with it matches what the reader sees
		* as "most recent".
		*/
		function byRecentActivity(a, b) {
			if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
			return a.id < b.id ? -1 : 1;
		}
		/**
		* Recent-activity order: live conversations lead, then newest message time.
		* Only the Recent section uses this; Workspace groups stay strictly by
		* activity so a running-but-quiet session cannot split a project's list.
		*/
		function byRunningThenActivity(a, b) {
			/* `running` can be absent on a summary; normalise so a missing value and
			   an explicit false never make two equal rows swap places. */
			const ar = a.running === true;
			const br = b.running === true;
			if (ar !== br) return ar ? -1 : 1;
			if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
			return a.id < b.id ? -1 : 1;
		}
		/** Fold state is a local view preference; survive reloads, tolerate storage being blocked. */
		const RECENT_FOLDED_KEY = "dsh.pinned.recent.folded";
		function readRecentFolded() {
			try { return window.localStorage.getItem(RECENT_FOLDED_KEY) === "1"; } catch { return false; }
		}
		function writeRecentFolded(folded) {
			try { window.localStorage.setItem(RECENT_FOLDED_KEY, folded ? "1" : "0"); } catch {}
		}
		function orderByRecency(sessionIds, summaries) {
			return sessionIds.flatMap((id) => {
				const summary = summaries[id];
				if (summary === void 0) return [];
				return [{
					id,
					rank: summary.updatedAt
				}];
			}).sort((a, b) => {
				if (a.rank !== b.rank) return b.rank - a.rank;
				return a.id < b.id ? -1 : 1;
			}).map((member) => member.id);
		}
		/**
		* Reconcile a browser-local manual order with current account membership.
		* Saved entries retain their relative order; new ordinary members follow them by recency.
		* @param memberIds - authoritative account membership.
		* @param savedOrder - previously saved browser-local order.
		* @param summaries - current Session metadata; unknown new members wait for their summaries.
		* @param rowState - global pin and archive membership; only account members can supplement the order.
		* @returns saved relative positions plus missing members ordered by pin, recency, and archive status.
		*/
		function reconcileManualOrder(memberIds, savedOrder, summaries, rowState) {
			const members = new Map(memberIds.map((id) => [id, id]));
			const included = /* @__PURE__ */ new Set();
			const ordered = [];
			for (const key of savedOrder ?? []) {
				const id = members.get(key);
				if (id === void 0 || included.has(key)) continue;
				ordered.push(id);
				included.add(key);
			}
			const archived = new Set(rowState?.archivedSessionIds);
			const pins = [];
			for (const sessionId of rowState?.pinnedSessionIds ?? []) {
				const id = members.get(sessionId);
				if (id === void 0 || included.has(id) || archived.has(id) || summaries[id] === void 0) continue;
				pins.push(id);
				included.add(id);
			}
			const ordinary = [];
			const archives = [];
			for (const id of orderByRecency([...members.values()].filter((id) => !included.has(id)), summaries)) if (archived.has(id)) archives.push(id);
			else ordinary.push(id);
			return [
				...pins,
				...ordered,
				...ordinary,
				...archives
			];
		}
		/**
		* Keep the selected provisional New Session ahead of either base order.
		* @param order - recency or reconciled manual order.
		* @param currentBlank - selected blank Session in this account, when present.
		* @returns a copy with the selected blank first and no duplicate slot.
		*/
		function pinCurrentBlank(order, currentBlank) {
			if (currentBlank === void 0) return [...order];
			return [currentBlank, ...order.filter((id) => id !== currentBlank)];
		}
		/**
		* Ordinary sessions are visible; among blank sessions, only the current one
		* is visible. Subagent children use their parent header catalog; archived
		* sessions follow the archived filter, while their accounting slots remain
		* either way so unarchiving restores position.
		*/
		function sessionVisible(session, current, archived, archivedFilter) {
			if (session.origin === "subagent") return false;
			if (session.blank && session.id !== current) return false;
			switch (archivedFilter) {
				case "default": return !archived.has(session.id);
				case "show": return true;
				case "only": return archived.has(session.id);
				/* v8 ignore next 2 -- closed-union backstop; only reached if the filter is forged */
				default: return assertNever$1(archivedFilter);
			}
		}
		/**
		* Keep the visible New Session placeholder first, then partition pinned and
		* ordinary rows without changing either partition's caller order.
		*/
		function sectionMembers(members, pinned, archived, hoistPinned = true) {
			/* The blank placeholder always leads: it is the selected Workspace's New
			   Session affordance, not a conversation.
			   `hoistPinned` is off for a Workspace group. The Pinned board at the top of
			   the sidebar already owns "pinned first", and hoisting inside the group too
			   split each Workspace into "pinned, then by activity" — a list that looked
			   half sorted. A Workspace therefore stays strictly newest-activity first. */
			const placeholders = [];
			const leading = [];
			const rest = [];
			for (const member of members) if (member.blank) placeholders.push(member);
			else if (hoistPinned && !archived.has(member.id) && pinned.has(member.id)) leading.push(member);
			else rest.push(member);
			return [
				...placeholders,
				...leading,
				...rest
			];
		}
		/**
		* A blank session is the selected Workspace's provisional New Session row;
		* its canonical title never enters search (blank rows are query-excluded)
		* and the renderer localizes its display label. Unnamed history also yields an
		* empty title for localization and does not match a directory-name title search.
		*/
		function sessionTitle(session) {
			return session.blank ? "" : session.title?.trim() ?? "";
		}
		/** Build one group without projecting session lineage into presentation. */
		function buildGroup(key, workspaceId, cwd, createdAt, label, members) {
			return {
				key,
				workspaceId,
				cwd,
				createdAt,
				label,
				sessions: [...members]
			};
		}
		/** Apply a stored Ungrouped order and append newly loose Sessions by recency. */
		function orderedUngrouped(members, stored, summaries) {
			const byId = new Map(members.map((session) => [session.id, session]));
			return (stored === void 0 ? orderByRecency(members.map((session) => session.id), summaries) : reconcileManualOrder(members.map((session) => session.id), stored, summaries)).flatMap((id) => {
				const session = byId.get(id);
				/* v8 ignore next -- ids are projected exclusively from the members used to build byId. */
				return session === void 0 ? [] : [session];
			});
		}
		/**
		* Group Sessions by Workspace: one group per caller-ordered entity, with
		* members resolved from caller-ordered sessionIds. Sessions outside every
		* Workspace trail in the browser-local Ungrouped order, which falls back to
		* recency before that order is initialized.
		*/
		function groupByWorkspace(list, workspaces, archived, archivedFilter, ungroupedOrder) {
			const current = mainSessionId(list);
			const groups = [];
			const accounted = /* @__PURE__ */ new Set();
			for (const workspace of workspaces) {
				const members = [];
				for (const id of workspace.sessionIds) {
					const summary = list.byId[id];
					if (summary === void 0) continue;
					accounted.add(id);
					if (!sessionVisible(summary, current, archived, archivedFilter)) continue;
					members.push(summary);
				}
				/* Host membership arrives in creation order, which says nothing about
				   what the reader touched last. Sort each Workspace by its own activity
				   so the conversation being worked on rises to the top of its group. */
				members.sort(byRecentActivity);
				if (archivedFilter === "only" && members.length === 0) continue;
				groups.push(buildGroup(workspace.workspaceId, workspace.workspaceId, workspace.path, Date.parse(workspace.createdAt), workspace.title, members));
			}
			const stray = list.ids.map((id) => list.byId[id]).filter((s) => s !== void 0 && !accounted.has(s.id) && sessionVisible(s, current, archived, archivedFilter));
			if (stray.length > 0) groups.push(buildGroup("", void 0, void 0, void 0, "", orderedUngrouped(stray, ungroupedOrder, list.byId)));
			return groups;
		}
		/** Keep navigation presentation independent from domain-owned interaction objects. */
		function visiblePendingKind(kind) {
			switch (kind) {
				case "approval":
				case "plan-review":
				case "question": return kind;
				default: return;
			}
		}
		function runningChildCount(list, parentId, statuses) {
			return list.projectionsBySession[parentId]?.values.subagentCatalog?.reduce((count, child) => count + ((statuses.get(child.id)?.running ?? list.byId[child.id]?.running) === true ? 1 : 0), 0) ?? 0;
		}
		function sessionNode(s, list, statuses, pinned, archived) {
			const status = statuses.get(s.id);
			const pendingInteraction = visiblePendingKind(status?.pendingInteraction?.kind);
			return {
				id: s.id,
				title: sessionTitle(s),
				blank: s.blank,
				running: status?.running ?? s.running,
				runningSubagentCount: runningChildCount(list, s.id, statuses),
				completed: status?.completionUnread === true,
				pinned: !archived.has(s.id) && pinned.has(s.id),
				archived: archived.has(s.id),
				updatedAt: s.updatedAt,
				...s.cwd === void 0 || s.cwd === "" ? {} : { cwd: s.cwd },
				...pendingInteraction === void 0 ? {} : { pendingInteraction },
				previous: previousVolumes(s.id, list.byId, archived)
			};
		}
		/**
		* Derive the workspace browser groups with every session as a top-level row.
		*
		* Every group shows, except that the archived-only filter drops groups
		* without visible members; sessions populate under expanded groups with
		* pinned rows leading in the selected local order. Blank sessions are
		* excluded except for the selected provisional New Session row; archived
		* sessions keep their slots and appear per the archived filter. Content
		* search lives outside this derivation (see {@link deriveSearchResults}).
		* @param list - sessions list snapshot (`mainView` retention feeds containsCurrent).
		* @param workspaces - real Workspaces in Host group order with caller-projected Session order.
		* @param rowState - registry-global pin and archive sets plus the archived filter.
		* @param statuses - unified UI status by Session.
		* @param view - local expansion arrays.
		* @returns group sections in render order.
		*/
		function deriveGroups(list, workspaces, rowState, statuses, view) {
			const archived = new Set(rowState.archivedSessionIds);
			const pinned = new Set(rowState.pinnedSessionIds);
			const expandedGroups = new Set(view.expandedGroups);
			const current = mainSessionId(list);
			const currentGroup = current === void 0 ? void 0 : owningGroupKey(workspaces, current);
			const groups = [];
			for (const g of groupByWorkspace(list, workspaces, archived, rowState.archivedFilter, view.ungroupedOrder)) {
				const expanded = expandedGroups.has(g.key);
				groups.push({
					key: g.key,
					workspaceId: g.workspaceId,
					cwd: g.cwd,
					createdAt: g.createdAt,
					label: g.label,
					sessionCount: g.sessions.length,
					expanded,
					containsCurrent: g.key === currentGroup,
					sessions: expanded ? sectionMembers(g.sessions, pinned, archived, false).map((session) => sessionNode(session, list, statuses, pinned, archived)) : []
				});
			}
			return groups;
		}
		/**
		* Select complete flat-list membership, independently of archive visibility.
		* @param list - sessions list snapshot.
		* @returns known ordinary Session ids, including archives and only the current blank.
		*/
		function sessionMemberIds(list) {
			return visibleSessionIds(list, [], "show");
		}
		/**
		* Select visible flat-list members without deriving row presentation or ordering.
		* @param list - sessions list snapshot.
		* @param archivedSessionIds - registry-global archive set.
		* @param archivedFilter - archived-row visibility choice.
		* @returns known visible Session ids in list order, including ordinary forks and only the current blank.
		*/
		function visibleSessionIds(list, archivedSessionIds, archivedFilter) {
			const archived = new Set(archivedSessionIds);
			const current = mainSessionId(list);
			return list.ids.filter((id) => {
				const s = list.byId[id];
				return s !== void 0 && sessionVisible(s, current, archived, archivedFilter);
			});
		}
		/**
		* Derive flat rows from the browser's complete ordered Session ids, with
		* pinned rows fronted ahead of the supplied order.
		* @param list - sessions list snapshot used to select the ids.
		* @param sessionIds - complete account members in the selected order, including hidden archives.
		* @param rowState - registry-global pin and archive sets plus the archived filter.
		* @param statuses - unified UI status by Session.
		* @returns flat rows in sectioned order with current status indicators.
		*/
		function deriveFlat(list, sessionIds, rowState, statuses) {
			const archived = new Set(rowState.archivedSessionIds);
			const pinned = new Set(rowState.pinnedSessionIds);
			const current = mainSessionId(list);
			return sectionMembers(sessionIds.flatMap((id) => {
				const session = list.byId[id];
				return session !== void 0 && sessionVisible(session, current, archived, rowState.archivedFilter) ? [session] : [];
			}), pinned, archived).map((session) => sessionNode(session, list, statuses, pinned, archived));
		}
		/**
		* Merge immediate title/Workspace/Session id substring matches with ranked Host content
		* matches. Local rows lead newest-first, content-only rows retain backend
		* order, and duplicate sessions receive the backend snippet in place.
		* @param list - session metadata authority.
		* @param workspaces - Workspace membership and display labels.
		* @param query - caller text; surrounding whitespace is ignored.
		* @param archivedSessionIds - registry-global archive set (members match per the archived filter).
		* @param archivedFilter - archived-row visibility choice; search follows it.
		* @param statuses - unified UI status by Session.
		* @param content - ranked Host content-search page.
		* @param limit - protocol-owned maximum merged row count.
		* @returns bounded deduplicated flat rows and a refine-query hint bit.
		*/
		function deriveSearchResults(list, workspaces, query, archivedSessionIds, archivedFilter, statuses, content, limit) {
			const q = query.trim().toLowerCase();
			if (q === "") return {
				items: [],
				hasMore: false
			};
			const archived = new Set(archivedSessionIds);
			const current = mainSessionId(list);
			const workspaceBySession = /* @__PURE__ */ new Map();
			for (const workspace of workspaces) for (const sessionId of workspace.sessionIds) if (!workspaceBySession.has(sessionId)) workspaceBySession.set(sessionId, workspace.title);
			const labelOf = (summary) => workspaceBySession.get(summary.id) ?? workspaceLabel(summary.cwd);
			const contentBySession = /* @__PURE__ */ new Map();
			for (const item of content.items) if (!contentBySession.has(item.sessionId)) contentBySession.set(item.sessionId, item);
			const local = [];
			for (const id of list.ids) {
				const summary = list.byId[id];
				if (summary === void 0 || summary.blank || !sessionVisible(summary, current, archived, archivedFilter)) continue;
				if (sessionTitle(summary).toLowerCase().includes(q) || labelOf(summary).toLowerCase().includes(q) || summary.id.toLowerCase().includes(q)) local.push(summary);
			}
			const localById = new Map(local.map((summary) => [summary.id, summary]));
			const orderedLocal = orderByRecency(local.map((summary) => summary.id), list.byId).map((id) => localById.get(id));
			const ordered = [];
			const included = /* @__PURE__ */ new Set();
			const include = (summary) => {
				if (included.has(summary.id)) return;
				included.add(summary.id);
				ordered.push(summary);
			};
			for (const summary of orderedLocal) include(summary);
			for (const item of content.items) {
				const summary = list.byId[item.sessionId];
				if (summary !== void 0 && !summary.blank && sessionVisible(summary, current, archived, archivedFilter)) include(summary);
			}
			return {
				items: ordered.slice(0, limit).map((summary) => {
					const match = contentBySession.get(summary.id);
					const status = statuses.get(summary.id);
					const pendingInteraction = visiblePendingKind(status?.pendingInteraction?.kind);
					return {
						id: summary.id,
						title: sessionTitle(summary),
						workspace: labelOf(summary),
						running: status?.running ?? summary.running,
						runningSubagentCount: runningChildCount(list, summary.id, statuses),
						...pendingInteraction === void 0 ? {} : { pendingInteraction },
						completed: status?.completionUnread === true,
						archived: archived.has(summary.id),
						...match === void 0 ? {} : { snippet: match.snippet }
					};
				}),
				hasMore: content.hasMore || ordered.length > limit
			};
		}
		/** Normalize separators for comparison without interpreting POSIX backslashes as separators. */
		function folderPath(path) {
			return (/^[A-Za-z]:[/\\]/.test(path) || path.startsWith("\\\\") ? path.replaceAll("\\", "/") : path).replace(/\/+$/, "");
		}
		/**
		* Find the nearest registered ancestor, excluding the Workspace directory itself.
		* Paths use Host spelling; matching is case-sensitive, like Workspace identity.
		* @param path - Workspace directory.
		* @param parents - registered Workspace directory paths.
		* @returns the owning parent path, or undefined when no parent contains the Workspace.
		*/
		function owningParentFolder(path, parents) {
			const child = folderPath(path);
			let owner;
			let length = -1;
			for (const parent of parents) {
				const root = folderPath(parent);
				if (root.length > length && child !== root && child.startsWith(`${root}/`)) {
					owner = parent;
					length = root.length;
				}
			}
			return owner;
		}
		//#endregion
		//#region lib/types/client/stores.js
		/**
		* The workspace browser's viewing store: the session-list grouping mode,
		* persisted across reloads. Module level exports the factory only (a
		* module-level handle would pin the store identity across plugin reloads);
		* register() receives the factory and the browser derives its PropsStore
		* share from the return type.
		*/
		/**
		* Settings namespace holding the pinboard layout on the Host.
		*
		* The layout used to live only in browser localStorage, so a second device
		* started from an empty layout and never saw later edits: groups created on
		* one machine did not exist on the other. Storing it in Host settings makes
		* every device read the same document.
		*/
		const PINBOARD_NS = 'pinned-sessions'
		/** Field under the namespace that carries the whole layout. */
		const PINBOARD_FIELD = 'layout'
		/**
		* Extract the layout fields from a store snapshot.
		* @param state - the persisted workspace view store.
		* @returns the layout, with only pinboard-owned fields.
		*/
		function layoutOf(state) {
			return {
				order: Array.isArray(state.pinboardOrder) ? state.pinboardOrder : [],
				groups: Array.isArray(state.pinboardGroups) ? state.pinboardGroups : [],
				members: state.pinboardGroupMembers ?? {},
				slots: state.pinboardSlotMemory ?? {},
			}
		}
		/** Browser-local order account for the hierarchy-free flat Session list. */
		const FLAT_SESSION_ORDER_KEY = "__flat_session_order__";
		/** Copy read-only projections into the persisted mutable store representation. */
		function copySessionOrders(orders) {
			return Object.fromEntries(Object.entries(orders).map(([key, order]) => [key, [...order]]));
		}
		/**
		* Create the workspace browser viewing store handle.
		* @returns the store handle (spec + type + identity + factory in one).
		*/
		function createWorkspaceViewStore() {
			return (0, _deepseek_ai_dsh_client_store.defineStore)({
				init: () => ({
					groupBy: "workspace",
					orderBy: "updated",
					groupExpansion: {},
					sessionOrderByAccount: {},
					archivedFilter: "default",
					/* Pinboard layout: a browser-local order for pinned Sessions and the
					   custom groups they can be arranged into. Both are keyed off the
					   registry-global pin set, never replace it: an unknown id is dropped
					   on read, so unpinning a Session also removes its layout entry. */
					pinboardOrder: [],
					pinboardGroups: [],
					pinboardGroupMembers: {},
					pinboardSlotMemory: {},
					looseCollapsed: false
				}),
				persist: "dsh.workspace.view.v5",
				actions: {
					setGroupBy: (d, mode) => {
						d.groupBy = mode;
					},
					setOrderBy: (d, mode, initialOrders) => {
						if (mode === d.orderBy) return;
						d.sessionOrderByAccount = mode === "manual" ? copySessionOrders(initialOrders) : {};
						d.orderBy = mode;
					},
					setGroupExpanded: (d, key, expanded) => {
						d.groupExpansion[key] = expanded;
					},
					retainAccountKeys: (d, workspaceKeys) => {
						const retained = new Set(workspaceKeys);
						d.groupExpansion = Object.fromEntries(Object.entries(d.groupExpansion).filter(([key]) => retained.has(key)));
						d.sessionOrderByAccount = Object.fromEntries(Object.entries(d.sessionOrderByAccount).filter(([key]) => retained.has(key)));
						delete d.sessionUpdatedAtByAccount;
					},
					syncSessionOrders: (d, orders) => {
						if (d.orderBy !== "manual") return;
						Object.assign(d.sessionOrderByAccount, copySessionOrders(orders));
					},
					setSessionOrder: (d, accountKey, order, initialOrders) => {
						if (d.orderBy === "updated") d.sessionOrderByAccount = copySessionOrders(initialOrders);
						else Object.assign(d.sessionOrderByAccount, copySessionOrders(initialOrders));
						d.orderBy = "manual";
						d.sessionOrderByAccount[accountKey] = [...order];
					},
					pinSessionOrder: (d, sessionId, accountKeys, source) => {
						const selected = new Set(accountKeys);
						d.sessionOrderByAccount = Object.fromEntries(Object.entries(source.members).map(([key, members]) => {
							const order = reconcileManualOrder(members, d.sessionOrderByAccount[key], source.summaries, source.rowState);
							return [key, selected.has(key) ? [sessionId, ...order.filter((id) => id !== sessionId)] : order];
						}));
					},
					setArchivedFilter: (d, filter) => {
						d.archivedFilter = filter;
					},
					/** Replace the board's pinned order (ids only; unknown ids are pruned on read). */
					setPinboardOrder: (d, order) => {
						d.pinboardOrder = [...order];
					},
					/**
					* Move one pinned Session to a slot in the board order, creating the
					* order from `base` when it has not been customised yet.
					*
					* Every pinboard action tolerates a draft persisted before these fields
					* existed: `init()` only seeds a NEW store, so an upgraded profile hands
					* the actions an object without `pinboardOrder`/`pinboardGroups` and a
					* bare `.length` or spread would throw.
					*/
					movePinnedSession: (d, sessionId, targetId, place, base) => {
						const current = Array.isArray(d.pinboardOrder) ? d.pinboardOrder : [];
						const seeded = current.length > 0 ? [...current] : [...(base ?? [])];
						/* The board renders `pinboardOrder` first and appends every pinned
						   row it does not mention, so a row missing from the record still
						   has a visible position. Locating the target in the record alone
						   made such a target unaddressable: `indexOf` answered -1, the row
						   was appended to the record's end, and the board kept drawing it
						   ahead of the unmentioned rows — a drag that looked like it did
						   nothing. Resolve against the order the board actually draws. */
						const seen = new Set(seeded);
						const order = seeded.filter((id) => id !== sessionId);
						for (const id of base ?? []) {
							if (id === sessionId || seen.has(id)) continue;
							seen.add(id);
							order.push(id);
						}
						/* A target that is no longer in the list (unpinned mid-drag) appends
						   rather than landing at an arbitrary index. */
						const at = targetId === void 0 ? -1 : order.indexOf(targetId);
						const index = at < 0 ? order.length : (place === "after" ? at + 1 : at);
						order.splice(index, 0, sessionId);
						d.pinboardOrder = order;
					},
					/** Create a group; returns nothing, the caller re-reads the snapshot. */
					addPinboardGroup: (d, name) => {
						const current = Array.isArray(d.pinboardGroups) ? d.pinboardGroups : [];
						d.pinboardGroups = [...current, { id: `g${Date.now().toString(36)}`, name, collapsed: false }];
					},
					renamePinboardGroup: (d, groupId, name) => {
						const current = Array.isArray(d.pinboardGroups) ? d.pinboardGroups : [];
						d.pinboardGroups = current.map((group) => group.id === groupId ? { ...group, name } : group);
					},
					removePinboardGroup: (d, groupId) => {
						const current = Array.isArray(d.pinboardGroups) ? d.pinboardGroups : [];
						d.pinboardGroups = current.filter((group) => group.id !== groupId);
						/* Drop the bucket outright, and any other bucket a member left empty, so a
						   deleted group leaves no empty entries in the persisted map. */
						d.pinboardGroupMembers = Object.fromEntries(Object.entries(d.pinboardGroupMembers ?? {})
							.filter(([key, ids]) => key !== groupId && ids.length > 0));
					},
					togglePinboardGroup: (d, groupId, collapsed) => {
						const current = Array.isArray(d.pinboardGroups) ? d.pinboardGroups : [];
						d.pinboardGroups = current.map((group) => group.id === groupId ? { ...group, collapsed } : group);
					},
					/** Fold or unfold the ungrouped bucket; a draft persisted before the field existed reads as expanded. */
					toggleLooseCollapsed: (d, collapsed) => {
						d.looseCollapsed = collapsed === true;
					},
					/** Assign a Session to a group, or to the board itself when `groupId` is null. */
					setPinboardGroupOf: (d, sessionId, groupId) => {
						const current = d.pinboardGroupMembers ?? {};
						/* Record the index the Session leaves from, so dragging it out and
						   back returns it to the same slot rather than appending. */
						const previous = Object.entries(current)
							.find(([, ids]) => ids.includes(sessionId));
						if (previous !== undefined) {
							d.pinboardSlotMemory = { ...(d.pinboardSlotMemory ?? {}), [sessionId]: {
								groupId: previous[0],
								index: previous[1].indexOf(sessionId)
							} };
						}
						const next = Object.fromEntries(Object.entries(current)
							.map(([key, ids]) => [key, ids.filter((id) => id !== sessionId)])
							.filter(([, ids]) => ids.length > 0));
						if (groupId !== null) {
							const target = [...(next[groupId] ?? [])];
							const memory = (d.pinboardSlotMemory ?? {})[sessionId];
							const index = memory !== undefined && memory.groupId === groupId
								? Math.min(memory.index, target.length)
								: target.length;
							target.splice(index, 0, sessionId);
							next[groupId] = target;
						}
						d.pinboardGroupMembers = next;
					},
					/**
					* Reorder one row inside a group. A group's own member array is the
					* order the board renders, so a drag within a group must move that
					* entry — moving `pinboardOrder` would reorder the global list and
					* leave the visible group unchanged.
					* @param d - draft store.
					* @param groupId - group whose order changes.
					* @param sessionId - row being moved.
					* @param targetId - row it lands next to; absent appends.
					* @param place - whether the row lands before or after the target.
					*/
					movePinnedWithinGroup: (d, groupId, sessionId, targetId, place) => {
						const current = (d.pinboardGroupMembers ?? {})[groupId];
						if (!Array.isArray(current)) return;
						const order = current.filter((id) => id !== sessionId);
						const at = targetId === void 0 ? -1 : order.indexOf(targetId);
						const index = at < 0 ? order.length : (place === "after" ? at + 1 : at);
						order.splice(index, 0, sessionId);
						d.pinboardGroupMembers = { ...(d.pinboardGroupMembers ?? {}), [groupId]: order };
					},
					/**
					* Drop every layout reference to a Session that is no longer pinned.
					*
					* Unpinning used to leave the id in `pinboardGroupMembers` forever: the
					* board skipped it while rendering, so the group silently accumulated
					* dead members. Two failures grew out of that backlog — a group could
					* carry dozens of ids no row could show, and `previousVolumes` maps
					* several retired ids onto one live volume, so the same id appeared
					* twice and `claimed` kept the first (invisible) copy. Removing the
					* references on unpin is what stops that backlog from rebuilding.
					* @param d - draft store.
					* @param sessionId - the Session leaving the pin set.
					*/
					/** Adopt a whole layout, used by the one-time dead-member prune. */
					replacePinboardLayout: (d, next) => {
						if (Array.isArray(next.pinboardOrder)) d.pinboardOrder = next.pinboardOrder;
						if (Array.isArray(next.pinboardGroups)) d.pinboardGroups = next.pinboardGroups;
						if (next.pinboardGroupMembers !== void 0) d.pinboardGroupMembers = next.pinboardGroupMembers;
						if (next.pinboardSlotMemory !== void 0) d.pinboardSlotMemory = next.pinboardSlotMemory;
					},
					forgetPinnedSession: (d, sessionId) => {
						const current = d.pinboardGroupMembers ?? {};
						let changed = false;
						const next = {};
						for (const [key, ids] of Object.entries(current)) {
							if (!Array.isArray(ids)) continue;
							if (!ids.includes(sessionId)) {
								next[key] = ids;
								continue;
							}
							const kept = ids.filter((id) => id !== sessionId);
							changed = true;
							if (kept.length > 0) next[key] = kept;
						}
						if (changed) d.pinboardGroupMembers = next;
						if (Array.isArray(d.pinboardOrder) && d.pinboardOrder.includes(sessionId)) {
							d.pinboardOrder = d.pinboardOrder.filter((id) => id !== sessionId);
						}
						if (d.pinboardSlotMemory !== void 0 && d.pinboardSlotMemory !== null && sessionId in d.pinboardSlotMemory) {
							const slots = { ...d.pinboardSlotMemory };
							delete slots[sessionId];
							d.pinboardSlotMemory = slots;
						}
					}
				}
			});
		}
		//#endregion
		//#region lib/types/client/pin-order.js
		/**
		* Every account's complete membership: each Workspace, Ungrouped, and the flat list.
		* @param workspaces - current Host Workspaces.
		* @param list - current Session list snapshot.
		* @param rowState - registry-global pin and archive sets.
		* @returns the order source for one pin write.
		*/
		function pinOrderSource(workspaces, list, rowState) {
			const accounted = new Set(workspaces.flatMap((workspace) => workspace.sessionIds));
			return {
				members: Object.fromEntries([
					...workspaces.map((workspace) => [workspace.workspaceId, workspace.sessionIds]),
					["", list.ids.filter((id) => list.byId[id] !== void 0 && !accounted.has(id))],
					[FLAT_SESSION_ORDER_KEY, sessionMemberIds(list)]
				]),
				summaries: list.byId,
				rowState
			};
		}
		/**
		* The accounts a pinned Session leads: its group (or Ungrouped) and the flat list.
		* @param workspaces - current Host Workspaces.
		* @param sessionId - the Session being pinned.
		* @returns the account keys `pinSessionOrder` fronts.
		*/
		function pinOrderAccounts(workspaces, sessionId) {
			return [owningGroupKey(workspaces, sessionId), FLAT_SESSION_ORDER_KEY];
		}
		//#endregion
		//#region lib/types/client/navigation.js
		/** Workspace archive and directory UI capability. */
		/** Structured directory failure exposed to directory UI consumers. */
		var DirectoryBrowseError = class extends Error {
			rpcError;
			name = "DirectoryBrowseError";
			/** @param rpcError - Host directory business failure. */
			constructor(rpcError) {
				super(`directory browse failed: ${rpcError.code}: ${rpcError.message}`);
				this.rpcError = rpcError;
			}
		};
		/** Implements Workspace archive and directory UI operations. */
		var UiWorkspaceService = class extends _deepseek_ai_cordis.Service {
			directoryPicker;
			workspaces;
			sessions;
			view;
			notify;
			/** The latest in-flight connection per Workspace; a request joins it only when both name the same preset. */
			connecting = /* @__PURE__ */ new Map();
			lifetime = new AbortController();
			selection = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)({}, { persist: { name: "dsh.sessions.current" } });
			mainReference;
			restorationNavigation;
			/**
			* @param ctx - Client root Context.
			* @param directoryPicker - the directory-picking Remote namespace.
			* @param workspaces - pure Workspace Controller.
			* @param sessions - pure Session Controller.
			* @param view - the browser's viewing-store write set (one instance shared with its registration).
			* @param notify - show one notice through the Workspace notice channel.
			*/
			constructor(ctx, directoryPicker, workspaces, sessions, view, notify) {
				super(ctx, "uiWorkspace");
				this.directoryPicker = directoryPicker;
				this.workspaces = workspaces;
				this.sessions = sessions;
				this.view = view;
				this.notify = notify;
				ctx.effect(() => {
					const stop = this.watchNavigation();
					return () => {
						stop();
						this.lifetime.abort();
						const reference = this.mainReference;
						this.mainReference = void 0;
						reference?.release();
					};
				}, "ui-workspace: Workspace navigation policy");
			}
			connectWorkspace(workspaceId, options = {}) {
				return this.connectBlank(workspaceId, options);
			}
			/**
			* @param reuse - preset for the reused or created blank.
			*/
			async connectBlank(workspaceId, reuse) {
				const workspace = this.workspaces.list.getSnapshot().items.find((item) => item.workspaceId === workspaceId);
				if (workspace === void 0) throw new Error(`uiWorkspace.connectWorkspace: unknown workspace ${workspaceId}`);
				const inflight = this.connecting.get(workspaceId);
				if (inflight !== void 0 && inflight.agentPreset === reuse.agentPreset) return inflight.attempt;
				const attempt = this.createInWorkspace(workspace, reuse).finally(() => {
					if (this.connecting.get(workspaceId)?.attempt === attempt) this.connecting.delete(workspaceId);
				});
				this.connecting.set(workspaceId, {
					agentPreset: reuse.agentPreset,
					attempt
				});
				return attempt;
			}
			/** Name the first reusable member blank; a requested preset also skips blanks listing another preset. */
			createInWorkspace(workspace, options) {
				const archived = this.workspaces.list.getSnapshot().archivedSessionIds;
				const sessions = this.sessions.list.getSnapshot();
				const blank = sessions.ids.find((id) => {
					const summary = sessions.byId[id];
					const listed = summary?.projectionValues?.agentPreset;
					return summary !== void 0 && summary.blank && summary.cwd === workspace.path && workspace.sessionIds.includes(id) && !archived.includes(id) && (options.agentPreset === void 0 || typeof listed !== "string" || listed === options.agentPreset);
				});
				return this.createNamed({
					workspaceId: workspace.workspaceId,
					...blank === void 0 ? {} : { sessionId: blank },
					...options.agentPreset === void 0 ? {} : { agentPreset: options.agentPreset }
				});
			}
			/**
			* Create through the Host. A named blank the Host declined may still read as
			* blank from stale cached list metadata, which hides it from the Session tree;
			* its projections are reloaded so the row reflects its log.
			*/
			async createNamed(request) {
				const sessionId = await this.sessions.create(request);
				const named = request.sessionId;
				if (named !== void 0 && named !== sessionId) this.sessions.refreshProjections(named).catch((reason) => {
					console.warn("declined blank Session projection reload failed:", reason);
				});
				return sessionId;
			}
			/**
			* Reopen a saved blank Session under the preset its log recorded, or under
			* the Host default once that preset no longer activates. Listed values are
			* cached hints that can lag the log after an unclean Host exit, so the
			* Session's projections are reloaded before the preset is read; a Session
			* that still awaits a format migration reloads only those cached hints.
			*/
			async restoreBlank(workspaceId, sessionId) {
				await this.sessions.refreshProjections(sessionId);
				const recorded = this.sessions.list.getSnapshot().byId[sessionId]?.projectionValues?.agentPreset;
				const request = {
					workspaceId,
					sessionId
				};
				if (typeof recorded !== "string") return this.createNamed(request);
				try {
					return await this.createNamed({
						...request,
						agentPreset: recorded
					});
				} catch (error) {
					const code = sessionCreateErrorOf(error)?.rpcError.code;
					if (code !== "agent-preset/not-found" && code !== "agent-preset/invalid") throw error;
					return this.createNamed(request);
				}
			}
			openSession(target) {
				this.replaceMain(target, this.lifetime.signal, "reveal");
			}
			openWorkspace(workspaceId, beforeOpen, options = {}) {
				return this.openWorkspaceSession(workspaceId, beforeOpen, options);
			}
			async openWorkspaceSession(workspaceId, beforeOpen, reuse) {
				const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal]);
				let sessionId;
				try {
					sessionId = await this.connectBlank(workspaceId, reuse);
				} catch (error) {
					if (!navigation.aborted) this.notify({
						kind: "createFailed",
						message: creationFailureMessage(error)
					});
					throw error;
				}
				if (navigation.aborted) return;
				this.replaceMain(sessionId, navigation, "reveal", beforeOpen);
			}
			async forkSession(sessionId, onCreated, options) {
				return this.sessions.fork({
					sessionId,
					increaseTitle: true,
					...onCreated === void 0 ? {} : { onCreated },
					...options?.allowMigration === void 0 ? {} : { allowMigration: options.allowMigration }
				});
			}
			startSession(workspaceId, options) {
				const { agentPreset, ...draft } = options ?? {};
				const draftOptions = options === void 0 ? void 0 : draft;
				const initializeDraft = draftOptions !== void 0 && (draftOptions.prompt !== void 0 || (draftOptions.whenDraftExists ?? (draftOptions.clearPreviousDraft === true ? "replace" : "keep")) === "replace");
				const workspace = this.workspaces.list.getSnapshot();
				const sessions = this.sessions.list.getSnapshot();
				const current = this.mainReference?.sessionId;
				const currentWorkspaceId = current === void 0 ? void 0 : workspace.items.find((item) => item.sessionIds.includes(current))?.workspaceId;
				const recent = workspace.phase === "ready" && sessions.phase === "ready" ? recentWorkspace(workspace.items, sessions.byId) : void 0;
				const target = workspaceId ?? currentWorkspaceId ?? recent;
				if (target === void 0) {
					if (initializeDraft) {
						this.notify({
							kind: "createFailed",
							message: this.ctx.locale.bind("workspace")("draft.workspaceRequired")
						});
						return;
					}
					this.clearMain();
					return;
				}
				this.openWorkspace(target, initializeDraft ? (id) => {
					const binding = this.sessions.binding(id);
					if (binding === void 0) this.draftPreparationFailed();
					this.prepareDraft(binding, draftOptions);
				} : void 0, agentPreset === void 0 ? {} : { agentPreset }).catch((reason) => {
					console.warn("new session failed:", reason);
				});
			}
			prepareDraft(binding, options) {
				const conversation = this.ctx.get("conversation");
				if (conversation === void 0) this.draftPreparationFailed();
				if (conversation.input.requestDraftInitialization(binding, options) === "blocked") this.draftPreparationFailed();
			}
			draftPreparationFailed() {
				const message = this.ctx.locale.bind("workspace")("draft.initializationFailed");
				this.notify({
					kind: "createFailed",
					message
				});
				throw new Error(message);
			}
			async archiveSession(sessionId, options = {}) {
				await this.workspaces.archiveSession(sessionId, options);
				if (this.mainReference?.sessionId === sessionId) this.clearMain();
				/* Archiving removes the Session from the Host pin set just like
				   unpinning does. Its layout entry has to go the same way, otherwise a
				   later pin within the same mount lands back in the group and slot it
				   held before instead of starting in the ungrouped bucket. */
				this.view.forgetPinnedSession(sessionId);
			}
			async unarchiveSession(sessionId) {
				await this.workspaces.unarchiveSession(sessionId);
			}
			async pinSession(sessionId) {
				await this.workspaces.pinSession(sessionId);
				const { items, pinnedSessionIds, archivedSessionIds } = this.workspaces.list.getSnapshot();
				this.view.pinSessionOrder(sessionId, pinOrderAccounts(items, sessionId), pinOrderSource(items, this.sessions.list.getSnapshot(), {
					pinnedSessionIds,
					archivedSessionIds
				}));
			}
			async unpinSession(sessionId) {
				await this.workspaces.unpinSession(sessionId);
				/* The layout outlives the pin set by design, but a group entry for an
				   unpinned Session can never render again. Drop it here so the board
				   does not keep an invisible member in every group it was dragged into. */
				this.view.forgetPinnedSession(sessionId);
			}
			async pickDirectory() {
				const result = await this.directoryPicker.pick();
				if (!result.ok) throw new Error(`directory picker failed: ${result.error.message}`);
				return result.value;
			}
			async listDirectory(path, signal) {
				const result = await this.directoryPicker.list(path, signal);
				if (!result.ok) throw new DirectoryBrowseError(result.error);
				return result.value;
			}
			async createDirectory(path, name) {
				const result = await this.directoryPicker.createDirectory(path, name);
				if (!result.ok) throw new DirectoryBrowseError(result.error);
				return result.value;
			}
			whenAccess(workspaceId, action, callback) {
				const access = this.ctx.get("remoteAccess");
				/* v8 ignore next -- this plugin injects remoteAccess, so the service is active while uiWorkspace is reachable. */
				if (access === void 0) throw new Error("ui-workspace: whenAccess requires the remoteAccess service");
				return access.whenResourceAccess("workspace", workspaceId, action, callback);
			}
			watchNavigation() {
				let initial = "waiting";
				const reconcile = () => {
					if (this.lifetime.signal.aborted) return;
					if (this.clearArchivedCurrent()) return;
					if (initial !== "waiting" || this.restorationNavigation?.aborted === true) return;
					const workspace = this.workspaces.list.getSnapshot();
					const sessions = this.sessions.list.getSnapshot();
					if (workspace.phase !== "ready" || sessions.phase !== "ready") return;
					if (this.mainReference !== void 0) {
						initial = "done";
						return;
					}
					initial = "connecting";
					this.restoreSelection(workspace, sessions).then(() => {
						initial = "done";
					}, (reason) => {
						if (this.lifetime.signal.aborted) return;
						initial = "waiting";
						console.warn("initial Session restoration failed:", reason);
					});
				};
				const disposeWorkspaces = this.workspaces.list.subscribe(reconcile);
				const disposeSessions = this.sessions.list.subscribe(reconcile);
				reconcile();
				return () => {
					this.lifetime.abort();
					disposeSessions();
					disposeWorkspaces();
				};
			}
			async restoreSelection(workspaces, sessions) {
				const saved = this.selection.getSnapshot();
				if (saved.subagentAddress !== void 0) {
					this.replaceMain(saved.subagentAddress, this.lifetime.signal, "preserve");
					return;
				}
				const summary = saved.sessionId === void 0 ? void 0 : sessions.byId[saved.sessionId];
				const workspace = summary === void 0 ? void 0 : workspaces.items.find((item) => item.sessionIds.includes(summary.id));
				if (summary !== void 0 && (!summary.blank || workspace === void 0)) {
					this.replaceMain(summary.id, this.lifetime.signal, "preserve");
					return;
				}
				const navigation = AbortSignal.any([this.ctx.layout.beginNavigation(), this.lifetime.signal]);
				this.restorationNavigation = navigation;
				let sessionId;
				if (summary !== void 0 && workspace !== void 0 && summary.cwd === workspace.path && !workspaces.archivedSessionIds.includes(summary.id)) sessionId = await this.restoreBlank(workspace.workspaceId, summary.id);
				let target = workspace?.workspaceId ?? recentWorkspace(workspaces.items, sessions.byId);
				if (target === void 0 && workspaces.items.length === 0 && sessions.ids.length === 0) {
					const prepared = await this.initializeDefaultWorkspace(navigation);
					if (navigation.aborted) return;
					target = prepared?.workspaceId;
				}
				if (sessionId === void 0 && target !== void 0) sessionId = await this.connectWorkspace(target);
				if (sessionId !== void 0 && !navigation.aborted) this.replaceMain(sessionId, navigation, "preserve");
			}
			async initializeDefaultWorkspace(signal) {
				try {
					return await this.workspaces.initializeDefault(signal);
				} catch (_error) {
					if (!signal.aborted) this.notify({ kind: "defaultWorkspaceFailed" });
					return;
				}
			}
			/** @returns true when an archived current selection was cleared. */
			clearArchivedCurrent() {
				const current = this.mainReference?.sessionId;
				if (current === void 0 || !this.workspaces.list.getSnapshot().archivedSessionIds.includes(current)) return false;
				this.clearMain();
				return true;
			}
			clearMain() {
				const previous = this.mainReference;
				this.mainReference = void 0;
				this.selection.set({});
				previous?.release();
				this.ctx.layout.selectPanel(null);
			}
			replaceMain(target, signal, panel, beforeOpen) {
				signal.throwIfAborted();
				const reference = this.sessions.retain(target, { source: "mainView" });
				try {
					signal.throwIfAborted();
					beforeOpen?.(reference.sessionId);
					if (signal.aborted) {
						reference.release();
						return;
					}
					const subagentAddress = typeof target === "string" ? this.sessions.subagentAddress(reference.sessionId) : target;
					this.selection.set({
						sessionId: reference.sessionId,
						...subagentAddress === void 0 ? {} : { subagentAddress }
					});
				} catch (error) {
					reference.release();
					throw error;
				}
				const previous = this.mainReference;
				this.mainReference = reference;
				previous?.release();
				if (panel === "reveal") this.ctx.layout.selectPanel(null);
			}
		};
		/**
		* `error` as the Session Controller's creation failure, or undefined when it
		* is not one. Client plugin bundles do not share error-class identity, so the
		* name decides.
		*/
		function sessionCreateErrorOf(error) {
			return error instanceof Error && error.name === "SessionCreateError" ? error : void 0;
		}
		/**
		* The words a failed Session creation is reported in: a Host refusal keeps its
		* stable code and message; any other failure keeps its own message.
		*/
		function creationFailureMessage(error) {
			const refused = sessionCreateErrorOf(error);
			if (refused !== void 0) return `${refused.rpcError.code}: ${refused.rpcError.message}`;
			return error instanceof Error ? error.message : String(error);
		}
		/** Stable tie-breaking follows Host Workspace order. */
		function recentWorkspace(workspaces, sessions) {
			let selected;
			let selectedTime = Number.NEGATIVE_INFINITY;
			for (const workspace of workspaces) {
				let latest = Number.NEGATIVE_INFINITY;
				for (const sessionId of workspace.sessionIds) {
					const session = sessions[sessionId];
					if (session !== void 0) latest = Math.max(latest, session.updatedAt);
				}
				if (latest === Number.NEGATIVE_INFINITY) latest = Date.parse(workspace.createdAt);
				if (selected === void 0 || latest > selectedTime) {
					selected = workspace.workspaceId;
					selectedTime = latest;
				}
			}
			return selected;
		}
		//#endregion
		//#region ../../../node_modules/.pnpm/clsx@2.1.1/node_modules/clsx/dist/clsx.mjs
		function r(e) {
			var t, f, n = "";
			if ("string" == typeof e || "number" == typeof e) n += e;
			else if ("object" == typeof e) if (Array.isArray(e)) {
				var o = e.length;
				for (t = 0; t < o; t++) e[t] && (f = r(e[t])) && (n && (n += " "), n += f);
			} else for (f in e) e[f] && (n && (n += " "), n += f);
			return n;
		}
		function clsx() {
			for (var e, t, f = 0, n = "", o = arguments.length; f < o; f++) (e = arguments[f]) && (t = r(e)) && (n && (n += " "), n += t);
			return n;
		}
		//#endregion
		//#region \0dsh-css:/home/runner/work/deepseek-harness/deepseek-harness/packages/client/ui-workspace/src/client/rows/WorkspaceBrowser.module.css.mjs
		const css$2 = ".psb-pinned,.psb-pinned *{user-select:none}.psb-pinned-newgroup input{user-select:text}.psb-pinned{flex:none;display:flex;flex-direction:column;margin-bottom:6px;padding-bottom:4px;border-bottom:.5px solid var(--dsw-alias-border-l1);background:transparent}.psb-pinned-head{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:5px;height:26px;padding-inline:calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset));color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;letter-spacing:.02em;background:var(--dsw-specific-sidebar-fill)}.psb-pinned-head svg{flex:none}.psb-pinned-count{margin-inline-start:auto;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary);font-size:11px}.psb-pinned-add{flex:none;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;font-size:13px;line-height:1;transition:background-color 120ms var(--ds-ease-in-out,ease),color 120ms var(--ds-ease-in-out,ease)}.psb-pinned-add:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}.psb-rail{position:relative;flex:none;align-self:center;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:36px;height:36px;margin:0 0 12px;padding:0;border:none;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;transition:background-color 120ms var(--ds-ease-in-out,ease),color 120ms var(--ds-ease-in-out,ease)}@media (hover:hover){.psb-rail:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-brand-primary)}}.psb-rail:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}.psb-rail svg{flex:none}.psb-rail-count{position:absolute;top:2px;inset-inline-end:1px;min-width:14px;padding:0 3px;box-sizing:border-box;border-radius:999px;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-inverted,#fff);font-variant-numeric:tabular-nums;font-size:9px;line-height:14px;text-align:center}@media (hover:none){.psb-row-pin,.psb-group-del{opacity:1}.psb-row-pin{box-sizing:border-box;width:28px;height:28px;margin-inline-start:0}.psb-group-del{box-sizing:border-box;width:28px;height:28px}.psb-pinned-add{box-sizing:border-box;width:28px;height:28px}}.psb-pinned-newgroup{display:flex;align-items:center;gap:4px;padding:2px 0 4px}.psb-pinned-newgroup input{flex:1;min-width:0;height:24px;box-sizing:border-box;padding:0 6px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none}.psb-pinned-newgroup input:focus{border-color:var(--dsw-alias-brand-primary)}.psb-pinned-list{display:flex;flex-direction:column;gap:1px}.psb-pinned-body{display:flex;flex-direction:column;gap:2px}.psb-group-block{display:flex;flex-direction:column;gap:1px;position:relative;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l1);padding:0 2px 3px;margin-bottom:5px;background:var(--dsw-alias-bg-layer-1);transition:background-color 120ms var(--ds-ease-in-out,ease),border-color 120ms var(--ds-ease-in-out,ease),box-shadow 120ms var(--ds-ease-in-out,ease)}.psb-group-block.psb-drop-into{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-state-business-primary);box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary)}.psb-group-label{display:flex;align-items:center;cursor:pointer;gap:5px;height:26px;border-radius:calc(var(--dsw-radius-md) - 1px) calc(var(--dsw-radius-md) - 1px) 0 0;background:var(--dsw-alias-bg-layer-2);padding-inline:calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset));border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:18px;letter-spacing:.01em;transition:background-color 120ms var(--ds-ease-in-out,ease),color 120ms var(--ds-ease-in-out,ease)}.psb-group-label:hover{background-color:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}.psb-group-label:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}.psb-group-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.psb-group-count{flex:none;margin-inline-start:2px;padding:0 5px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px;font-variant-numeric:tabular-nums}.psb-group-del{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;opacity:0;font-size:12px;line-height:1;transition:opacity 120ms var(--ds-ease-in-out,ease),color 120ms var(--ds-ease-in-out,ease)}.psb-group-label:hover .psb-group-del,.psb-group-del:focus-visible{opacity:1}.psb-group-del:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-state-error-primary)}.psb-chevron{flex:none;display:inline-flex;align-items:center;justify-content:center;width:12px;color:var(--dsw-alias-label-tertiary);transition:transform 140ms var(--ds-ease-in-out,ease)}.psb-chevron[data-collapsed='true']{transform:rotate(-90deg)}.psb-loose{border-color:transparent;border-top:.5px solid var(--dsw-alias-border-l1);border-radius:0;margin-top:3px;padding:3px 0 0;background:transparent}.psb-loose-label{font-weight:400;color:var(--dsw-alias-label-tertiary)}.psb-loose-mark{flex:none;display:inline-flex;align-items:center;justify-content:center;width:12px;opacity:.8}.psb-group-hint{border:.5px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);margin:2px 3px 3px;padding:5px 8px;text-align:center;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);transition:border-color 120ms var(--ds-ease-in-out,ease),color 120ms var(--ds-ease-in-out,ease)}.psb-drop-into .psb-group-hint{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-secondary)}.psb-grouped-row{display:flex;align-items:center}.psb-grouped-row>.psb-row{flex:1;min-width:0}/* The hover card wraps its anchor in a span, so the row is no longer a direct child: that wrapper must inherit the flex slot or the row collapses to its text width. */.psb-grouped-row>*{flex:1;min-width:0;display:flex}.psb-grouped-row>*>.psb-row{flex:1;min-width:0}.psb-row{display:flex;align-items:center;height:32px;position:relative;gap:0;padding-inline:calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset));border-radius:var(--dsw-radius-md);border-inline:var(--dsh-sidebar-paint-inset) solid transparent;background-clip:padding-box;box-sizing:border-box;cursor:pointer;user-select:none;color:var(--dsw-alias-label-primary);transition:background-color 100ms var(--ds-ease-in-out,ease),opacity 120ms var(--ds-ease-in-out,ease),transform 120ms var(--ds-ease-in-out,ease)}@media (hover:hover){.psb-row:hover{background-color:var(--dsw-alias-interactive-bg-hover)}}.psb-row[data-current='true']{background-color:var(--dsw-alias-interactive-bg-hover)}.psb-row[data-archived='true']{color:var(--dsw-alias-label-tertiary);cursor:default}.psb-row:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-alias-brand-primary);outline-offset:-2px}.psb-row-dragging{opacity:.4;transform:scale(.98)}.psb-row-title{flex:1;min-width:0;margin-inline-start:var(--dsh-sidebar-label-gap);margin-inline-end:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;line-height:20px}.psb-dot{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:20px}.psb-dot i{display:block;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-idle-primary)}.psb-dot[data-state='pending'] i{box-sizing:border-box;width:9px;height:9px;background:transparent;border:1.5px solid var(--dsw-alias-state-warn-primary)}.psb-dot[data-state='completed'] i{box-sizing:border-box;width:7px;height:7px;background:var(--dsw-alias-state-success-primary);box-shadow:0 0 0 1.5px var(--dsw-specific-sidebar-fill),0 0 0 3px var(--dsw-alias-state-success-primary);border-radius:50%}.psb-row-waiting{background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);box-shadow:inset 2px 0 0 0 var(--dsw-alias-state-warn-primary)}.psb-row-waiting:hover{background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 18%, transparent)}.psb-row-waiting .psb-row-title{color:var(--dsw-alias-label-primary);font-weight:500}.psb-row-done{background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent)}.psb-dot[data-state='waiting'] i{box-sizing:border-box;width:8px;height:8px;background:var(--dsw-alias-state-warn-primary);border-radius:50%;box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 22%, transparent)}.psb-dot[data-state='done'] i{box-sizing:border-box;width:6px;height:6px;background:var(--dsw-alias-state-success-primary);border-radius:50%}@media (prefers-reduced-motion:reduce){.psb-row-waiting{transition:none}}.psb-dot[data-state='running'] i{box-sizing:border-box;width:9px;height:9px;background:transparent;border:1.5px solid var(--dsw-alias-state-idle-primary);border-top-color:var(--dsw-alias-brand-primary);animation:psb-spin .8s linear infinite}@keyframes psb-spin{to{transform:rotate(360deg)}}.psb-row-pin{flex:none;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;margin-inline-start:2px;padding:0;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;opacity:0;transition:opacity 120ms var(--ds-ease-in-out,ease),color 120ms var(--ds-ease-in-out,ease)}.psb-row:hover .psb-row-pin,.psb-row:focus-within .psb-row-pin,.psb-row-pin:focus-visible{opacity:1}.psb-row-pin:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-brand-primary)}.psb-row-pin:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}/* ---- drop feedback -------------------------------------------------------   The landing slot is drawn as a real element rather than a border on the row,   so it can animate and so it does not shift layout. */.psb-vol-toggle{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;margin-inline-end:4px;padding:0;border:none;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;pointer-events:auto;position:relative;z-index:1;transition:transform 140ms var(--ds-ease-in-out,ease),color 120ms var(--ds-ease-in-out,ease)}.psb-vol-toggle:hover{color:var(--dsw-alias-label-secondary)}.psb-vol-toggle-open{transform:rotate(180deg)}.psb-vol-list{display:flex;flex-direction:column;gap:2px;margin-bottom:2px}.psb-vol-row{display:flex;align-items:center;gap:var(--dsh-sidebar-label-gap);height:28px;box-sizing:border-box;padding-inline-start:calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset) + 16px + var(--dsh-workspace-indent,0px) + 12px);padding-inline-end:8px;border-radius:var(--dsw-radius-md);cursor:pointer;color:var(--dsw-alias-label-tertiary);user-select:none}.psb-vol-row:hover{background-color:var(--dsw-alias-interactive-bg-hover)}.psb-vol-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}.psb-vol-mark{flex:none;width:3px;height:3px;border-radius:50%;background:var(--dsw-alias-border-l3)}.psb-row:has(.psb-vol-toggle)>span:first-child{order:-2}.psb-row:has(.psb-vol-toggle)>.psb-vol-toggle{order:1;margin-inline-start:2px;margin-inline-end:6px}.psb-vol-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:18px}@media (prefers-reduced-motion:reduce){.psb-vol-toggle{transition:none}}.psb-recent{margin-top:6px;padding-top:4px;border-top:.5px solid var(--dsw-alias-border-l1)}.psb-recent-head{height:26px;justify-content:flex-start;gap:6px;margin-bottom:0;cursor:pointer;user-select:none;border-radius:var(--dsw-radius-sm)}@media (hover:hover){.psb-recent-head:hover{background-color:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}.psb-recent-head:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}.psb-recent-head .psb-chevron{margin-inline-start:-2px}.psb-recent-count{flex:none;margin-inline-start:auto;padding:0 5px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px;font-variant-numeric:tabular-nums}.psb-recent-actions{display:flex;align-items:center;gap:4px}.psb-recent-more{flex:1;min-width:0;height:26px;padding:0;border:none;background:transparent;border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-tertiary);cursor:pointer;text-align:start;padding-inline-start:calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset) + 16px + var(--dsh-workspace-indent,0px));font-size:12px;line-height:18px;transition:color 120ms var(--ds-ease-in-out,ease),background-color 120ms var(--ds-ease-in-out,ease)}.psb-recent-more:hover{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover)}.psb-recent-more:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-alias-brand-primary);outline-offset:-2px}@media (prefers-reduced-motion:reduce){.psb-recent-more{transition:none}}.psb-drop-line{position:relative;height:0;flex:none;z-index:3;pointer-events:none}.psb-drop-line::before{content:'';position:absolute;left:calc(var(--dsh-sidebar-paint-inset) + 4px);right:4px;top:-1px;height:2px;border-radius:1px;background:var(--dsw-alias-state-business-primary);animation:psb-drop-in 120ms var(--ds-ease-in-out,ease)}/* A vertical blue bar at the LEFT edge marks the exact insertion slot, so the reader can see where the row will land before releasing the drag. */.psb-drop-line::after{content:'';position:absolute;left:var(--dsh-sidebar-paint-inset);top:-9px;width:3px;height:18px;border-radius:2px;background:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-specific-sidebar-fill)}/* Insertion marker lives on the row's own pseudo-elements: no wrapper DOM, so React never   remounts the HoverCard and the row keeps its 250px width mid-drag. */.psb-row.psb-slot-before::before,.psb-row.psb-slot-after::before{content:'';position:absolute;left:calc(var(--dsh-sidebar-paint-inset) + 4px);right:4px;height:2px;border-radius:1px;background:var(--dsw-alias-state-business-primary);pointer-events:none;z-index:3;animation:psb-drop-in 120ms var(--ds-ease-in-out,ease)}.psb-row.psb-slot-before::after,.psb-row.psb-slot-after::after{content:'';position:absolute;left:var(--dsh-sidebar-paint-inset);width:3px;height:18px;border-radius:2px;background:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-specific-sidebar-fill);pointer-events:none;z-index:3}.psb-row.psb-slot-before::before{top:-1px}.psb-row.psb-slot-after::before{bottom:-1px}.psb-row.psb-slot-before::after{top:-9px}.psb-row.psb-slot-after::after{bottom:-9px}@keyframes psb-drop-in{from{opacity:0;transform:scaleX(.6)}to{opacity:1;transform:scaleX(1)}}.psb-drop-into{outline:none}@keyframes psb-land{from{background-color:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary)}to{background-color:transparent;box-shadow:none}}.psb-row-landed{animation:psb-land 620ms var(--ds-ease-in-out,ease)}@keyframes psb-group-glow{0%{box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary)}100%{box-shadow:inset 0 0 0 1px transparent}}.psb-group-block.psb-landed{animation:psb-group-glow 620ms var(--ds-ease-in-out,ease)}@media (prefers-reduced-motion:reduce){  .psb-row,.psb-row-pin,.psb-group-block,.psb-group-label,.psb-group-del,.psb-chevron,.psb-pinned-add,.psb-group-hint,.psb-rail{transition:none}  .psb-row-dragging{transform:none}  .psb-drop-line::before,.psb-drop-line::after,.psb-row.psb-slot-before::before,.psb-row.psb-slot-after::before,.psb-row-landed,.psb-group-block.psb-landed{animation:none}  .psb-dot[data-state='running'] i{animation:none;border-color:var(--dsw-alias-state-idle-primary);border-top-color:var(--dsw-alias-brand-primary)}}.bhn1Oq_root{--dsh-session-list-edge-inset:var(--dsh-sidebar-inline-padding);--dsh-session-list-scrollbar-width:5px;--dsh-session-list-scrollbar-offset:2px;box-sizing:border-box;min-height:0;padding-right:var(--dsh-session-list-edge-inset);flex-direction:column;flex:1;display:flex}.bhn1Oq_root.bhn1Oq_rail{padding-right:0}.bhn1Oq_iconButton{border-radius:var(--dsw-radius-sm);cursor:pointer;width:28px;height:28px;color:var(--dsw-alias-label-secondary);background:0 0;border:none;flex:none;justify-content:center;align-items:center;padding:0;display:inline-flex}.bhn1Oq_iconButton:focus-visible,.bhn1Oq_searchButton:focus-visible,.bhn1Oq_clearButton:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}@media (hover:hover){.bhn1Oq_iconButton:hover{background:var(--dsw-alias-interactive-bg-hover)}}.bhn1Oq_viewOptionsMenu{min-width:200px}.bhn1Oq_sectionHeader{height:36px;padding-left:var(--dsh-sidebar-row-padding);box-sizing:border-box;border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary);flex:none;justify-content:flex-end;align-items:center;gap:4px;margin-bottom:4px;display:flex;overflow:hidden}.bhn1Oq_root:not(.bhn1Oq_rail) .bhn1Oq_sectionHeader{margin-top:2px;margin-right:-4px}.bhn1Oq_root:not(.bhn1Oq_rail) .bhn1Oq_sectionHeader.bhn1Oq_searchSpacingMotion{transition:margin-right .18s var(--ds-ease-in-out), padding-inline .18s var(--ds-ease-in-out), gap .18s var(--ds-ease-in-out)}.bhn1Oq_root:not(.bhn1Oq_rail) .bhn1Oq_sectionHeader:not(:has(.bhn1Oq_searchExpanded)){padding-right:1px}.bhn1Oq_sectionLabel{white-space:nowrap;opacity:1;visibility:visible;min-width:0;max-width:45%;transition:max-width .18s var(--ds-ease-in-out), margin-right .18s var(--ds-ease-in-out), opacity .12s var(--ds-ease-in-out), transform .18s var(--ds-ease-in-out), visibility 0s linear;flex:none;line-height:20px;position:relative;left:-1px;overflow:hidden}.bhn1Oq_sectionLabelHidden{opacity:0;visibility:hidden;max-width:0;margin-right:-4px;transition-delay:0s,0s,0s,0s,.18s;transform:translate(-4px)}.bhn1Oq_searchSlot{box-sizing:border-box;min-width:0;max-width:28px;transition:max-width .18s var(--ds-ease-in-out), padding-left .18s var(--ds-ease-in-out);flex:1;align-items:center;margin-left:auto;padding-left:0;display:flex}.bhn1Oq_searchSlotExpanded{max-width:100%;padding-left:0}.bhn1Oq_headerActions{opacity:1;visibility:visible;max-width:60px;transition:max-width .18s var(--ds-ease-in-out), opacity .12s var(--ds-ease-in-out), transform .18s var(--ds-ease-in-out), visibility 0s linear;flex:none;align-items:center;gap:4px;display:flex;overflow:hidden}.bhn1Oq_headerActionsHidden{opacity:0;visibility:hidden;pointer-events:none;max-width:0;transition-delay:0s,0s,0s,.18s;transform:translate(4px)}.bhn1Oq_search{box-sizing:border-box;border-radius:var(--dsw-radius-sm);cursor:text;width:100%;height:28px;color:var(--dsw-alias-label-secondary);transition:width .18s var(--ds-ease-in-out), padding .18s var(--ds-ease-in-out), border-color .18s var(--ds-ease-in-out), background-color .18s var(--ds-ease-in-out);background:0 0;border:none;flex:none;align-items:center;gap:0;margin:0;padding:0;display:flex;overflow:hidden}.bhn1Oq_root:not(.bhn1Oq_rail) .bhn1Oq_sectionHeader:has(.bhn1Oq_searchExpanded){padding-inline:calc(var(--dsh-sidebar-paint-inset) + 1px);gap:0;margin-right:0}.bhn1Oq_sectionHeader:has(.bhn1Oq_searchExpanded) .bhn1Oq_sectionLabelHidden{margin-right:0}.bhn1Oq_searchExpanded{border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);width:100%;height:32px;color:var(--dsw-alias-label-caption);background:0 0;margin-inline:0;padding:0 4px 0 0}.bhn1Oq_searchButton{border-radius:var(--dsw-radius-sm);cursor:pointer;width:28px;height:28px;color:inherit;background:0 0;border:none;flex:none;justify-content:center;align-items:center;padding:0;display:inline-flex}.bhn1Oq_searchExpanded .bhn1Oq_searchButton{width:28px;height:32px}@media (hover:hover){.bhn1Oq_searchButton:hover{background:var(--dsw-alias-interactive-bg-hover)}.bhn1Oq_searchExpanded .bhn1Oq_searchButton:hover{background:0 0}}.bhn1Oq_searchInput{opacity:0;pointer-events:none;width:0;min-width:0;color:var(--dsw-alias-label-primary);transition:opacity .12s var(--ds-ease-in-out);background:0 0;border:none;outline:none;flex:1;font-size:13px;line-height:18px}.bhn1Oq_searchExpanded .bhn1Oq_searchInput{opacity:1;pointer-events:auto;margin-left:-2px}.bhn1Oq_searchInput::placeholder{color:var(--dsw-alias-label-tertiary)}.bhn1Oq_clearButton{border-radius:var(--dsw-radius-sm);cursor:pointer;width:24px;height:24px;color:var(--dsw-alias-label-secondary);background:0 0;border:none;flex:none;justify-content:center;align-items:center;padding:0;display:inline-flex}@media (hover:hover){.bhn1Oq_clearButton:hover{background:var(--dsw-alias-interactive-bg-hover)}}.bhn1Oq_rail .bhn1Oq_sectionHeader{justify-content:flex-start;gap:0;margin-bottom:12px;padding-left:0}.bhn1Oq_rail .bhn1Oq_headerActions{max-width:none}.bhn1Oq_rail .bhn1Oq_iconButton{border-radius:var(--dsw-radius-md);width:36px;height:36px;color:var(--dsw-alias-label-primary)}.bhn1Oq_rail .bhn1Oq_search{border-radius:var(--dsw-radius-md);background:0 0;border-color:#0000;gap:0;width:36px;height:36px;margin:0 0 12px;padding:0}.bhn1Oq_rail .bhn1Oq_searchButton{border-radius:var(--dsw-radius-md);width:36px;height:36px;color:var(--dsw-alias-label-primary)}@media (hover:hover){.bhn1Oq_rail .bhn1Oq_searchButton:hover{background:var(--dsw-alias-interactive-bg-hover)}}.bhn1Oq_listArea{min-height:0;margin-left:-4px;margin-right:calc(-1 * var(--dsh-session-list-edge-inset));flex-direction:column;flex:1;padding-left:4px;display:flex;overflow:visible}.bhn1Oq_rail .bhn1Oq_listArea{margin-left:0;margin-right:0;padding-left:0}.bhn1Oq_treeBody{flex-direction:column;flex:1;min-height:0;display:flex;position:relative}.bhn1Oq_fade{left:0;right:var(--dsh-session-list-edge-inset);background:linear-gradient(to bottom, transparent, var(--dsw-specific-sidebar-fill));pointer-events:none;height:24px;position:absolute;bottom:0}[data-platform=darwin] .bhn1Oq_fade{display:none}.bhn1Oq_wide{animation:bhn1Oq_wide-in .2s var(--ds-ease-in-out)}@keyframes bhn1Oq_wide-in{0%{opacity:0}}.bhn1Oq_list{min-height:0;margin-left:-4px;margin-right:var(--dsh-session-list-scrollbar-offset);padding-left:4px;padding-right:calc(var(--dsh-session-list-edge-inset) - var(--dsh-session-list-scrollbar-width) - var(--dsh-session-list-scrollbar-offset));scrollbar-gutter:stable;flex:1;padding-bottom:16px;overflow-y:auto}.bhn1Oq_flatList>*+*,.bhn1Oq_searchTree>[role=treeitem]+[role=treeitem],.bhn1Oq_groupSection>*+*{margin-top:2px}.bhn1Oq_searchStatus{color:var(--dsw-alias-label-tertiary);padding:10px 12px;font-size:12px;line-height:18px}.bhn1Oq_skeletonRow{align-items:flex-start;gap:var(--dsh-sidebar-label-gap);box-sizing:border-box;min-height:48px;padding:6px var(--dsh-sidebar-row-padding) 7px;display:flex}.bhn1Oq_skeletonDot{corner-shape:round;border-radius:50%;flex:none;width:16px;height:16px}.bhn1Oq_skeletonBars{flex-direction:column;flex:1;gap:6px;min-width:0;display:flex}.bhn1Oq_skeletonDot,.bhn1Oq_skeletonBar{background:var(--dsw-alias-bg-skeleton);animation:2s cubic-bezier(.36,0,.64,1) infinite bhn1Oq_search-skeleton}.bhn1Oq_skeletonBar{border-radius:var(--dsw-radius-xs);width:65%;height:16px}.bhn1Oq_skeletonBarWide{width:90%;height:13px}@keyframes bhn1Oq_search-skeleton{0%{opacity:1}40%{opacity:.6}80%,to{opacity:1}}.bhn1Oq_groupSection{position:relative}.bhn1Oq_groupSection+.bhn1Oq_groupSection{margin-top:4px}.bhn1Oq_listTopDropIndicator,.bhn1Oq_workspaceDropBefore:before,.bhn1Oq_workspaceDropAfter:after{content:\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\"\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\\";z-index:1;background:linear-gradient(55deg, transparent calc(50% - 1px), var(--dsw-alias-state-business-primary) calc(50% - 1px) calc(50% + 1px), transparent calc(50% + 1px)) 0 0 / 5px 7px no-repeat, linear-gradient(125deg, transparent calc(50% - 1px), var(--dsw-alias-state-business-primary) calc(50% - 1px) calc(50% + 1px), transparent calc(50% + 1px)) 0 5px / 5px 7px no-repeat, linear-gradient(var(--dsw-alias-state-business-primary) 0 0) 4px 5px / calc(100% - 4px) 2px no-repeat;pointer-events:none;height:12px;position:absolute;left:0;right:0}.bhn1Oq_listTopDropIndicator{top:-8px;left:0;right:var(--dsh-session-list-edge-inset)}.bhn1Oq_listTopDropActive>.bhn1Oq_workspaceDropBefore:first-child:before{display:none}.bhn1Oq_workspaceDropBefore:before{top:-8px}.bhn1Oq_workspaceDropAfter:after{bottom:-8px}.bhn1Oq_sessionOverflowButton{border-radius:var(--dsw-radius-sm);width:100%;height:28px;padding:0 var(--dsh-sidebar-row-padding) 0 calc(var(--dsh-sidebar-row-padding) + 16px + var(--dsh-sidebar-label-gap) + var(--dsh-workspace-indent,0px));cursor:pointer;text-align:left;color:var(--dsw-alias-label-tertiary);background:0 0;border:none;font-size:12px}.bhn1Oq_groupSection>.bhn1Oq_sessionOverflowButton{margin-top:0}@media (hover:hover){.bhn1Oq_sessionOverflowButton:hover{color:var(--dsw-alias-label-secondary);background:0 0}}.bhn1Oq_empty{color:var(--dsw-alias-label-tertiary);padding:16px 12px;font-size:13px}.bhn1Oq_emptyState{color:var(--dsw-alias-label-tertiary);flex-direction:column;align-items:center;gap:8px;margin-top:80px;padding:0 12px;font-size:13px;line-height:20px;display:flex}.bhn1Oq_emptyState>svg{color:var(--dsw-alias-label-caption);margin-bottom:4px}.bhn1Oq_emptyAction{cursor:pointer;color:var(--dsw-alias-link);background:0 0;border:none;padding:0;font-size:13px;line-height:20px}.bhn1Oq_renameInput{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-lg);width:100%;height:44px;color:var(--dsw-alias-label-primary);background:0 0;outline:none;padding:7px 14px;font-size:14px;font-weight:400;line-height:22px}.bhn1Oq_renameInput:disabled{color:var(--dsw-alias-label-dimmed)}.bhn1Oq_renameError{color:var(--dsw-alias-state-error-primary);margin-top:8px;font-size:12px;line-height:18px}.bhn1Oq_deleteAction:not(:disabled){color:var(--dsw-alias-state-error-primary)}.bhn1Oq_deleteStatus{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}.bhn1Oq_archiveActivity{color:var(--dsw-alias-label-primary);margin:0 0 8px;padding-left:18px;font-size:13px;line-height:20px}.bhn1Oq_archiveActivity li{overflow-wrap:anywhere}@media (pointer:coarse){.bhn1Oq_searchInput,.bhn1Oq_renameInput{font-size:16px}}@media (prefers-reduced-motion:reduce){.bhn1Oq_wide,.bhn1Oq_skeletonDot,.bhn1Oq_skeletonBar{animation:none}.bhn1Oq_root:not(.bhn1Oq_rail) .bhn1Oq_sectionHeader.bhn1Oq_searchSpacingMotion,.bhn1Oq_search,.bhn1Oq_sectionLabel,.bhn1Oq_searchSlot,.bhn1Oq_searchInput,.bhn1Oq_headerActions{transition:none}}";
		const tagId$2 = "@yf-river/dsh-pinned-sessions/WorkspaceBrowser.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$2) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@yf-river/dsh-pinned-sessions";
			tag.dataset.pluginCss = tagId$2;
			tag.textContent = css$2;
			document.head.appendChild(tag);
		}
		var WorkspaceBrowser_module_css_default = {
			"archiveActivity": "bhn1Oq_archiveActivity",
			"clearButton": "bhn1Oq_clearButton",
			"deleteAction": "bhn1Oq_deleteAction",
			"deleteStatus": "bhn1Oq_deleteStatus",
			"empty": "bhn1Oq_empty",
			"emptyAction": "bhn1Oq_emptyAction",
			"emptyState": "bhn1Oq_emptyState",
			"fade": "bhn1Oq_fade",
			"flatList": "bhn1Oq_flatList",
			"groupSection": "bhn1Oq_groupSection",
			"headerActions": "bhn1Oq_headerActions",
			"headerActionsHidden": "bhn1Oq_headerActionsHidden",
			"iconButton": "bhn1Oq_iconButton",
			"list": "bhn1Oq_list",
			"listArea": "bhn1Oq_listArea",
			"listTopDropActive": "bhn1Oq_listTopDropActive",
			"listTopDropIndicator": "bhn1Oq_listTopDropIndicator",
			"rail": "bhn1Oq_rail",
			"renameError": "bhn1Oq_renameError",
			"renameInput": "bhn1Oq_renameInput",
			"root": "bhn1Oq_root",
			"search": "bhn1Oq_search",
			"search-skeleton": "bhn1Oq_search-skeleton",
			"searchButton": "bhn1Oq_searchButton",
			"searchExpanded": "bhn1Oq_searchExpanded",
			"searchInput": "bhn1Oq_searchInput",
			"searchSlot": "bhn1Oq_searchSlot",
			"searchSlotExpanded": "bhn1Oq_searchSlotExpanded",
			"searchSpacingMotion": "bhn1Oq_searchSpacingMotion",
			"searchStatus": "bhn1Oq_searchStatus",
			"searchTree": "bhn1Oq_searchTree",
			"sectionHeader": "bhn1Oq_sectionHeader",
			"sectionLabel": "bhn1Oq_sectionLabel",
			"sectionLabelHidden": "bhn1Oq_sectionLabelHidden",
			"sessionOverflowButton": "bhn1Oq_sessionOverflowButton",
			"skeletonBar": "bhn1Oq_skeletonBar",
			"skeletonBarWide": "bhn1Oq_skeletonBarWide",
			"skeletonBars": "bhn1Oq_skeletonBars",
			"skeletonDot": "bhn1Oq_skeletonDot",
			"skeletonRow": "bhn1Oq_skeletonRow",
			"treeBody": "bhn1Oq_treeBody",
			"viewOptionsMenu": "bhn1Oq_viewOptionsMenu",
			"wide": "bhn1Oq_wide",
			"wide-in": "bhn1Oq_wide-in",
			"workspaceDropAfter": "bhn1Oq_workspaceDropAfter",
			"workspaceDropBefore": "bhn1Oq_workspaceDropBefore"
		};
		//#endregion
		//#region lib/types/client/rows/WorkspaceDialogs.js
		/** Workspace rename and removal dialogs, keyed by their captured request. */
		/** @param props - captured request, current Workspace list, and existing mutations. @returns the active dialog. */
		function WorkspaceDialogs({ request, workspaces, renameWorkspace, deleteWorkspace, settleWorkspaceAction, t }) {
			const composingRef = (0, react.useRef)(false);
			const renameTarget = request.action === "rename" ? request : null;
			const [renameDraft, setRenameDraft] = (0, react.useState)(request.displayTitle);
			const [renaming, setRenaming] = (0, react.useState)(false);
			const [renameError, setRenameError] = (0, react.useState)(null);
			const renameTrimmed = renameDraft.trim();
			const renameDuplicate = renameTarget !== null && renameTrimmed !== "" && workspaces.some((w) => w.workspaceId !== renameTarget.workspaceId && w.title === renameTrimmed);
			const renameBlocked = renaming || renameTrimmed === "" || renameTarget === null || renameTrimmed === renameTarget.storedTitle || renameDuplicate;
			const closeRename = () => {
				if (renaming) return;
				settleWorkspaceAction();
				setRenameError(null);
			};
			const confirmRename = () => {
				if (renameBlocked) return;
				setRenaming(true);
				setRenameError(null);
				renameWorkspace(renameTarget.workspaceId, renameTrimmed).then(() => {
					setRenaming(false);
					settleWorkspaceAction();
				}).catch((reason) => {
					setRenaming(false);
					setRenameError(reason instanceof Error ? reason.message : String(reason));
				});
			};
			const deleteTarget = request.action === "delete" ? request : null;
			const [deleting, setDeleting] = (0, react.useState)(false);
			const [deleteCommittedId, setDeleteCommittedId] = (0, react.useState)(null);
			const [deleteError, setDeleteError] = (0, react.useState)(null);
			(0, react.useEffect)(() => {
				if (deleteCommittedId === null || workspaces.some((workspace) => workspace.workspaceId === deleteCommittedId)) return;
				setDeleting(false);
				setDeleteCommittedId(null);
				settleWorkspaceAction();
			}, [
				deleteCommittedId,
				workspaces,
				settleWorkspaceAction
			]);
			const closeDelete = () => {
				if (deleting) return;
				settleWorkspaceAction();
				setDeleteError(null);
			};
			const confirmDelete = () => {
				/* v8 ignore next -- the Modal is absent without a target and its button is disabled while deleting. */
				if (deleting || deleteTarget === null) return;
				setDeleting(true);
				setDeleteCommittedId(null);
				setDeleteError(null);
				deleteWorkspace(deleteTarget.workspaceId).then(() => {
					setDeleteCommittedId(deleteTarget.workspaceId);
				}).catch((reason) => {
					setDeleting(false);
					setDeleteError(reason instanceof Error ? reason.message : String(reason));
				});
			};
			return (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [(0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: renameTarget !== null,
				onClose: closeRename,
				closeLabel: t("close"),
				title: t("rename.workspace.title"),
				footer: (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					disabled: renaming,
					onClick: closeRename,
					children: t("cancel")
				}), (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "primary",
					disabled: renameBlocked,
					onClick: confirmRename,
					children: t("rename")
				})] }),
				children: [
					(0, react_jsx_runtime.jsx)("input", {
						className: WorkspaceBrowser_module_css_default.renameInput,
						value: renameDraft,
						"aria-label": t("field.workspaceName"),
						"data-modal-autofocus": true,
						disabled: renaming,
						onFocus: (e) => {
							e.target.select();
						},
						onChange: (e) => {
							setRenameDraft(e.target.value);
							setRenameError(null);
						},
						onCompositionStart: () => {
							composingRef.current = true;
						},
						onCompositionEnd: () => {
							composingRef.current = false;
						},
						onKeyDown: (e) => {
							if (e.key === "Enter" && !composingRef.current) {
								e.preventDefault();
								confirmRename();
							}
						}
					}),
					renameDuplicate && (0, react_jsx_runtime.jsx)("div", {
						className: WorkspaceBrowser_module_css_default.renameError,
						role: "alert",
						children: t("conflict.named", { name: renameTrimmed })
					}),
					renameError !== null && (0, react_jsx_runtime.jsx)("div", {
						className: WorkspaceBrowser_module_css_default.renameError,
						role: "alert",
						children: renameError
					})
				]
			}), (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: deleteTarget !== null,
				onClose: closeDelete,
				closeLabel: t("close"),
				title: t("delete.workspace"),
				...deleteTarget === null ? {} : { description: t("delete.desc", { name: deleteTarget.displayTitle }) },
				footer: (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					disabled: deleting,
					onClick: closeDelete,
					children: t("cancel")
				}), (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					className: WorkspaceBrowser_module_css_default.deleteAction,
					disabled: deleting,
					onClick: confirmDelete,
					children: t("delete.workspace")
				})] }),
				children: [deleting && (0, react_jsx_runtime.jsx)("div", {
					className: WorkspaceBrowser_module_css_default.deleteStatus,
					role: "status",
					children: t("delete.pending")
				}), deleteError !== null && (0, react_jsx_runtime.jsx)("div", {
					className: WorkspaceBrowser_module_css_default.renameError,
					role: "alert",
					children: deleteError
				})]
			})] });
		}
		/**
		* The text one Workspace is labeled with. A Workspace still carrying the
		* automatic first-use title reads as the caller's localized default name; every
		* other title reads verbatim in every language. A title the user typed as
		* exactly {@link DEFAULT_WORKSPACE_DIRECTORY} is labeled as the default too;
		* nothing else depends on the distinction.
		* @param title - stored Workspace title.
		* @param localizedDefault - the default Workspace name in the active language.
		* @returns the title to display.
		*/
		function workspaceDisplayTitle(title, localizedDefault) {
			return title === "default-workspace" ? localizedDefault : title;
		}
		//#endregion
		//#region \0dsh-css:/home/runner/work/deepseek-harness/deepseek-harness/packages/client/ui-workspace/src/client/rows/Rows.module.css.mjs
		const css$1 = ".YDXeBa_projectRow,.YDXeBa_sessionRow{align-items:center;gap:var(--dsh-sidebar-label-gap);border-radius:var(--dsw-radius-md);border-inline:var(--dsh-sidebar-paint-inset) solid transparent;box-sizing:border-box;padding:0 8px;cursor:pointer;-webkit-user-select:none;user-select:none;color:var(--dsw-alias-label-primary);background-clip:padding-box;padding-inline-start:calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset) + var(--dsh-workspace-indent,0px));display:flex}@media (hover:hover){.YDXeBa_projectRow:hover{background-color:var(--dsw-alias-interactive-bg-hover)}}.YDXeBa_sessionRow.YDXeBa_selected{background-color:var(--dsw-alias-interactive-bg-hover)}.YDXeBa_dragPreview{background:var(--dsw-specific-sidebar-fill)}.YDXeBa_searchResultRow{box-sizing:border-box;border-radius:var(--dsw-radius-lg);width:100%;min-height:48px;padding:4px calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset));border:none;border-inline:var(--dsh-sidebar-paint-inset) solid transparent;cursor:pointer;text-align:left;color:var(--dsw-alias-label-primary);background:padding-box padding-box;flex-direction:column;align-items:stretch;display:flex}@media (hover:hover){.YDXeBa_searchResultRow:hover{background-color:var(--dsw-alias-interactive-bg-hover)}}.YDXeBa_searchResultRow.YDXeBa_selected{background-color:var(--dsw-alias-interactive-bg-hover)}.YDXeBa_searchResultHeading{align-items:center;min-width:0;display:flex}.YDXeBa_searchResultTitle{min-width:0;margin:0 var(--dsh-sidebar-label-gap);text-overflow:ellipsis;white-space:nowrap;flex:0 auto;font-size:14px;line-height:20px;overflow:hidden}.YDXeBa_searchResultMeta{min-width:0;margin-left:calc(16px + var(--dsh-sidebar-label-gap));align-items:center;gap:6px;display:flex}.YDXeBa_searchResultWorkspace,.YDXeBa_searchResultSnippet{text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:17px;overflow:hidden}.YDXeBa_searchResultWorkspace{max-width:40%;color:var(--dsw-alias-label-tertiary);flex:none}.YDXeBa_searchResultWorkspace:only-child{max-width:100%}.YDXeBa_searchResultSnippet{min-width:0;color:var(--dsw-alias-label-secondary);flex:1}.YDXeBa_projectRow{box-sizing:border-box;align-items:center;height:34px}.YDXeBa_projectRow .YDXeBa_rowActions{height:20px}.YDXeBa_sessionRow{gap:0;height:32px}.YDXeBa_sessionRow .YDXeBa_title{margin:0 6px 0 var(--dsh-sidebar-label-gap)}.YDXeBa_slot{width:16px;height:20px;color:var(--dsw-alias-label-tertiary);flex:none;justify-content:center;align-items:center;display:inline-flex}.YDXeBa_visuallyHidden{clip:rect(0 0 0 0);white-space:nowrap;width:1px;height:1px;position:absolute;overflow:hidden}.YDXeBa_folderActive{color:var(--dsw-alias-state-business-primary)}.YDXeBa_projectRow .YDXeBa_chevron{display:none}@media (hover:hover){.YDXeBa_projectRow:hover .YDXeBa_chevron{display:inline-flex}.YDXeBa_projectRow:hover .YDXeBa_folder{display:none}}.YDXeBa_arrow{transition:transform .15s var(--ds-ease-in-out)}.YDXeBa_arrowOpen{transform:rotate(90deg)}.YDXeBa_projectText{flex-direction:column;flex:1;gap:2px;min-width:0;display:flex}.YDXeBa_title{text-overflow:ellipsis;white-space:nowrap;min-width:0;font-size:14px;line-height:20px;overflow:hidden}.YDXeBa_renameInput{border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-button-elevated-fill);min-width:0;color:inherit;outline:none;padding:0 2px;font-size:14px;line-height:20px}.YDXeBa_sessionRow .YDXeBa_title{flex:1}.YDXeBa_sessionRow .YDXeBa_title[data-scrolled]{mask-image:linear-gradient(90deg,#0000,#000 12px)}.YDXeBa_sessionRow .YDXeBa_title[data-clipped]{mask-image:linear-gradient(270deg,#0000,#000 12px)}.YDXeBa_sessionRow .YDXeBa_title[data-scrolled][data-clipped]{mask-image:linear-gradient(90deg,#0000,#000 12px calc(100% - 12px),#0000)}.YDXeBa_meta{text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:20px;overflow:hidden}.YDXeBa_time{color:var(--dsw-alias-label-tertiary);flex:none;margin-inline-end:-1px;font-size:10px;line-height:16px}.YDXeBa_pinIndicator{width:16px;height:20px;color:var(--dsw-alias-label-caption);flex:none;justify-content:center;align-items:center;margin-left:6px;display:inline-flex}.YDXeBa_sessionRow.YDXeBa_archived .YDXeBa_title,.YDXeBa_searchResultRow.YDXeBa_archived .YDXeBa_searchResultTitle,.YDXeBa_searchResultRow.YDXeBa_archived .YDXeBa_searchResultWorkspace,.YDXeBa_searchResultRow.YDXeBa_archived .YDXeBa_searchResultSnippet{color:var(--dsw-alias-label-caption)}.YDXeBa_dot{flex:none}.YDXeBa_rowActions{flex:none;align-items:center;gap:13px;display:none}@media (hover:hover){.YDXeBa_projectRow:hover .YDXeBa_rowActions,.YDXeBa_searchResultRow:hover .YDXeBa_rowActions{display:inline-flex}}.YDXeBa_projectRow.YDXeBa_menuOpen .YDXeBa_rowActions{display:inline-flex}.YDXeBa_rowQuickActions{display:contents}.YDXeBa_searchResultHeading .YDXeBa_rowActions{margin-left:auto}.YDXeBa_rowResting{color:var(--dsw-alias-label-tertiary);flex:none;align-items:center;gap:6px;display:inline-flex}.YDXeBa_rowResting .YDXeBa_pinIndicator{margin-left:0}@media (hover:hover){.YDXeBa_sessionRow:hover{background-color:var(--dsw-alias-interactive-bg-hover)}.YDXeBa_sessionRow:hover .YDXeBa_rowActions,.YDXeBa_sessionRow.YDXeBa_menuOpen .YDXeBa_rowActions,html[data-input-modality=keyboard] .YDXeBa_sessionRow:focus-within .YDXeBa_rowActions{display:inline-flex}.YDXeBa_sessionRow:hover .YDXeBa_rowResting,.YDXeBa_sessionRow.YDXeBa_menuOpen .YDXeBa_rowResting,html[data-input-modality=keyboard] .YDXeBa_sessionRow:focus-within .YDXeBa_rowResting{display:none}.YDXeBa_sessionRow:hover .YDXeBa_title,.YDXeBa_sessionRow.YDXeBa_menuOpen .YDXeBa_title{text-overflow:clip}}@media (hover:none){.YDXeBa_projectRow .YDXeBa_rowActions,.YDXeBa_searchResultRow .YDXeBa_rowActions,.YDXeBa_sessionRow .YDXeBa_rowActions{display:inline-flex}.YDXeBa_sessionRow .YDXeBa_timestamp,.YDXeBa_sessionRow:has(.YDXeBa_pinnedAction) .YDXeBa_pinIndicator,.YDXeBa_sessionRow .YDXeBa_rowQuickActions>[data-slot]>:not(.YDXeBa_pinnedAction),.YDXeBa_projectRow[aria-expanded=false] .YDXeBa_rowActions{display:none}.YDXeBa_sessionRow .YDXeBa_pinnedAction{order:-1}}.YDXeBa_projectRow.YDXeBa_menuOpen,.YDXeBa_sessionRow.YDXeBa_menuOpen{background-color:var(--dsw-alias-interactive-bg-hover)}.YDXeBa_sessionRow.YDXeBa_dropBefore,.YDXeBa_sessionRow.YDXeBa_dropAfter{position:relative}.YDXeBa_sessionRow.YDXeBa_dropBefore:before,.YDXeBa_sessionRow.YDXeBa_dropAfter:after{content:\"\";z-index:1;left:calc(-1 * var(--dsh-sidebar-paint-inset));right:calc(4px - var(--dsh-sidebar-paint-inset));background:linear-gradient(55deg, transparent calc(50% - 1px), var(--dsw-alias-state-business-primary) calc(50% - 1px) calc(50% + 1px), transparent calc(50% + 1px)) 0 0 / 5px 7px no-repeat, linear-gradient(125deg, transparent calc(50% - 1px), var(--dsw-alias-state-business-primary) calc(50% - 1px) calc(50% + 1px), transparent calc(50% + 1px)) 0 5px / 5px 7px no-repeat, linear-gradient(var(--dsw-alias-state-business-primary) 0 0) 4px 5px / calc(100% - 4px) 2px no-repeat;pointer-events:none;height:12px;position:absolute}.YDXeBa_sessionRow.YDXeBa_dropBefore:before{top:-7px}.YDXeBa_sessionRow.YDXeBa_dropAfter:after{bottom:-7px}.YDXeBa_hoverContent{flex-direction:column;gap:8px;display:flex}.YDXeBa_hoverTitle{color:#fff;overflow-wrap:break-word;font-size:14px;line-height:20px}.YDXeBa_hoverPath{color:#cfd3d6;word-break:break-all;font-size:12px;line-height:16px}.YDXeBa_hoverTime{color:#cfd3d6;font-size:12px;line-height:16px}.YDXeBa_hoverStatus{color:#adb2b8;align-items:center;gap:8px;font-size:12px;line-height:20px;display:flex}.YDXeBa_hoverArchived svg{flex-shrink:0;margin:0 -4px}.YDXeBa_iconButton{border-radius:var(--dsw-radius-xs);cursor:pointer;width:24px;height:24px;color:var(--dsw-alias-label-tertiary);background:0 0;border:none;flex:none;justify-content:center;align-items:center;margin:-4px;padding:0;display:inline-flex}.YDXeBa_iconButton:focus-visible{outline-offset:-2px}@media (hover:hover){.YDXeBa_iconButton:hover{color:var(--dsw-alias-label-primary)}}.YDXeBa_chevron{color:var(--dsw-alias-label-caption)}@media (prefers-reduced-motion:reduce){.YDXeBa_arrow{transition:none;animation:none}}";
		const tagId$1 = "@yf-river/dsh-pinned-sessions/Rows.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$1) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@yf-river/dsh-pinned-sessions";
			tag.dataset.pluginCss = tagId$1;
			tag.textContent = css$1;
			document.head.appendChild(tag);
		}
		var Rows_module_css_default = {
			"archived": "YDXeBa_archived",
			"arrow": "YDXeBa_arrow",
			"arrowOpen": "YDXeBa_arrowOpen",
			"chevron": "YDXeBa_chevron",
			"dot": "YDXeBa_dot",
			"dragPreview": "YDXeBa_dragPreview",
			"dropAfter": "YDXeBa_dropAfter",
			"dropBefore": "YDXeBa_dropBefore",
			"folder": "YDXeBa_folder",
			"folderActive": "YDXeBa_folderActive",
			"hoverArchived": "YDXeBa_hoverArchived",
			"hoverContent": "YDXeBa_hoverContent",
			"hoverPath": "YDXeBa_hoverPath",
			"hoverStatus": "YDXeBa_hoverStatus",
			"hoverTime": "YDXeBa_hoverTime",
			"hoverTitle": "YDXeBa_hoverTitle",
			"iconButton": "YDXeBa_iconButton",
			"menuOpen": "YDXeBa_menuOpen",
			"meta": "YDXeBa_meta",
			"pinIndicator": "YDXeBa_pinIndicator",
			"pinnedAction": "YDXeBa_pinnedAction",
			"projectRow": "YDXeBa_projectRow",
			"projectText": "YDXeBa_projectText",
			"renameInput": "YDXeBa_renameInput",
			"rowActions": "YDXeBa_rowActions",
			"rowQuickActions": "YDXeBa_rowQuickActions",
			"rowResting": "YDXeBa_rowResting",
			"searchResultHeading": "YDXeBa_searchResultHeading",
			"searchResultMeta": "YDXeBa_searchResultMeta",
			"searchResultRow": "YDXeBa_searchResultRow",
			"searchResultSnippet": "YDXeBa_searchResultSnippet",
			"searchResultTitle": "YDXeBa_searchResultTitle",
			"searchResultWorkspace": "YDXeBa_searchResultWorkspace",
			"selected": "YDXeBa_selected",
			"sessionRow": "YDXeBa_sessionRow",
			"slot": "YDXeBa_slot",
			"time": "YDXeBa_time",
			"timestamp": "YDXeBa_timestamp",
			"title": "YDXeBa_title",
			"visuallyHidden": "YDXeBa_visuallyHidden"
		};
		//#endregion
		//#region lib/types/client/rows/Rows.js
		/**
		* Workspace browser tree row components (figma Cell set 14:3080): pure presentational —
		* all data and callbacks arrive via props. Hover swaps (folder->chevron,
		* time->ellipsis, action buttons) are CSS-only, and a session row's clipped
		* title marquees programmatically while the row is hovered. Workspace row
		* menus share captured Workspace actions with right-click. A Session row's "..." menu and
		* its hover buttons are the `sidebar.workspaces.session.menu.item` and
		* `sidebar.workspaces.session.row.action` lists, rendered through the
		* browser's `renderSlot` with the menu's open state as the occurrence's hook
		* context; this package's own actions are entries like any plugin's. The
		* session and workspace hover cards are suppressed while a menu is open.
		*/
		/** Sidebar-owned layout values needed by row copies mounted outside the sidebar. */
		const DRAG_PREVIEW_PROPERTIES = [
			"--dsh-sidebar-row-padding",
			"--dsh-sidebar-label-gap",
			"--dsh-sidebar-paint-inset"
		];
		/** Row display title: blank rows show the localized New Session label. */
		function displayTitle(node, t) {
			return node.blank ? t("session.new") : node.title || t("session.untitled");
		}
		const MIN_TITLE_REVEAL_PX = 8;
		const TITLE_MARQUEE_PX_PER_MS = .03;
		/**
		* Place the title's scroll position and publish the stylesheet's fade-mask
		* hooks: `data-scrolled` while the title has left its start (left fade) and
		* `data-clipped` while text remains beyond the right edge (right fade).
		* @param title - the row's clipping title element.
		* @param left - scroll offset in CSS pixels.
		* @param range - the title's maximum scroll offset in CSS pixels.
		*/
		function placeTitle(title, left, range) {
			if (typeof title.scrollTo === "function") title.scrollTo({
				left,
				behavior: "instant"
			});
			else title.scrollLeft = left;
			if (left > 0) title.dataset.scrolled = "";
			else delete title.dataset.scrolled;
			if (left < range) title.dataset.clipped = "";
			else delete title.dataset.clipped;
		}
		/**
		* Return the title to its resting state: scrolled to the start with both fade
		* masks off, so the resting ellipsis renders at full strength.
		* @param title - the row's clipping title element.
		*/
		function restTitle(title) {
			if (typeof title.scrollTo === "function") title.scrollTo({
				left: 0,
				behavior: "instant"
			});
			else title.scrollLeft = 0;
			delete title.dataset.scrolled;
			delete title.dataset.clipped;
		}
		/**
		* Marquee a title wider than its one-line cell while its row is hovered: the
		* title clips its own text, so entering crawls it at a constant speed until the
		* far edge (a fork's incremented title, for example) is in view, then rests
		* there under the pointer. Overflow of at most {@link MIN_TITLE_REVEAL_PX}
		* stays put — a barely-clipped title moving a few pixels reads as jitter, not a
		* reveal. Leaving returns the title to the start in one step, because the
		* resting ellipsis and the narrowed cell would otherwise meet the text while it
		* travelled back. Reduced motion jumps to the far edge instead of crawling.
		* @param title - ref to the row's clipping title element.
		* @returns stable pointer enter/leave handlers for the row.
		*/
		function useTitleMarquee(title) {
			const frame = (0, react.useRef)(0);
			const revealing = (0, react.useRef)(false);
			(0, react.useEffect)(() => () => {
				cancelAnimationFrame(frame.current);
			}, []);
			return (0, react.useMemo)(() => ({
				enter: (event) => {
					if (event?.pointerType === "touch") return;
					/* v8 ignore next -- defensive: the title span renders unconditionally. */
					if (title.current === null) return;
					if (revealing.current) return;
					revealing.current = true;
					const element = title.current;
					const range = element.scrollWidth - element.clientWidth;
					if (range <= MIN_TITLE_REVEAL_PX) return;
					if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
						placeTitle(element, range, range);
						return;
					}
					cancelAnimationFrame(frame.current);
					let previous;
					let position = 0;
					const step = (now) => {
						position += previous === void 0 ? 0 : (now - previous) * TITLE_MARQUEE_PX_PER_MS;
						previous = now;
						placeTitle(element, Math.min(position, range), range);
						if (position < range) frame.current = requestAnimationFrame(step);
					};
					frame.current = requestAnimationFrame(step);
				},
				leave: () => {
					revealing.current = false;
					cancelAnimationFrame(frame.current);
					/* v8 ignore next -- defensive: the title span renders unconditionally. */
					if (title.current === null) return;
					restTitle(title.current);
				}
			}), [title]);
		}
		/** Localized compact relative time ("刚刚"/"5分钟" in zh, "now"/"5min" in en). */
		function timeLabel(updatedAt, now, t) {
			const { unit, n } = (0, _deepseek_ai_dsh_client_ui_primitives.relativeTime)(updatedAt, now);
			return unit === "now" ? t("time.now") : t(`time.${unit}`, { n });
		}
		/** Hover-card variant: distances wrap in the ago template; the now bucket stays bare (no "now ago"). */
		function hoverTimeLabel(updatedAt, now, t) {
			const { unit, n } = (0, _deepseek_ai_dsh_client_ui_primitives.relativeTime)(updatedAt, now);
			return unit === "now" ? t("time.now") : t("time.ago", { t: t(`time.${unit}`, { n }) });
		}
		/**
		* Absolute creation time through the dictionary's date template (the message
		* clock pattern): `toLocaleString` would follow the browser language, not the
		* app locale, and produce mixed-language text after a switch.
		*/
		function createdLabel(createdAt, t) {
			const d = new Date(createdAt);
			const pad2 = (v) => String(v).padStart(2, "0");
			return t("hover.created", { time: `${t("date.ymd", {
				y: d.getFullYear(),
				m: d.getMonth() + 1,
				d: d.getDate()
			})} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` });
		}
		/** Hover-card body: workspace title, display directory path, absolute creation time. */
		function WorkspaceHoverContent({ label, cwd, createdAt, t }) {
			return (0, react_jsx_runtime.jsxs)("div", {
				className: Rows_module_css_default.hoverContent,
				children: [
					(0, react_jsx_runtime.jsx)("div", {
						className: Rows_module_css_default.hoverTitle,
						children: label
					}),
					(0, react_jsx_runtime.jsx)("div", {
						className: Rows_module_css_default.hoverPath,
						children: cwd
					}),
					(0, react_jsx_runtime.jsx)("div", {
						className: Rows_module_css_default.hoverTime,
						children: createdLabel(createdAt, t)
					})
				]
			});
		}
		/** Pointer-position half of a row (insert line above or below). */
		function rowHalf(e) {
			const rect = e.currentTarget.getBoundingClientRect();
			return e.clientY < rect.top + rect.height / 2 ? "before" : "after";
		}
		/**
		* Project (workspace) header row: folder + title;
		* hover reveals the chevron and create button, and dwelling on a real
		* Workspace shows its hover card (the ungrouped bucket has none).
		* `containsCurrent` arrives on the node (derivation fact, no renderer scan).
		* Create and drag follow the Workspace access snapshot. Menu providers own
		* their access checks; the ungrouped bucket has no Workspace menu.
		* @param props.group - derived group node.
		* @param props.containsCurrentDescendant - highlight an ancestor even when its subtree is collapsed.
		* @param props.onToggle - expand/collapse the group.
		* @param props.onCreate - start a frontend Session inside this Workspace.
		* @param props.drag - optional workspace-row drag wiring.
		* @param props.home - host account home for POSIX hover-path abbreviation.
		* @param props.t - the browser root's locale seat.
		* @returns the row element.
		*/
		function ProjectRowItem(props) {
			const workspaceId = props.group.workspaceId;
			return workspaceId === void 0 ? (0, react_jsx_runtime.jsx)(UngroupedProjectRow, { ...props }) : (0, react_jsx_runtime.jsx)(WorkspaceProjectRow, {
				...props,
				workspaceId
			});
		}
		/** The ungrouped bucket's header: no Workspace resource, so starting a Session there asks the global resource. */
		function UngroupedProjectRow(props) {
			const create = props.useRemoteAccess("session/create");
			return (0, react_jsx_runtime.jsx)(ProjectRow, {
				...props,
				access: {
					create,
					reorder: false
				}
			});
		}
		/** A real Workspace's header: every action asks that Workspace's resource. */
		function WorkspaceProjectRow({ workspaceId, ...props }) {
			const { useWorkspaceAccess } = props;
			const access = {
				create: useWorkspaceAccess(workspaceId, "session/create"),
				reorder: useWorkspaceAccess(workspaceId, "workspace/insertBefore")
			};
			return (0, react_jsx_runtime.jsx)(ProjectRow, {
				...props,
				access
			});
		}
		function ProjectRow({ group, containsCurrentDescendant = false, onToggle, onCreate, drag: offeredDrag, home, newShortcut, t, access, openWorkspaceMenu, useContextMenuTarget, useContextMenu }) {
			const { getTriggerProps } = useContextMenu();
			const drag = access.reorder ? offeredDrag : void 0;
			const row = group;
			const label = row.workspaceId === void 0 ? t("group.ungrouped") : row.label;
			const active = containsCurrentDescendant || group.expanded && group.containsCurrent;
			const menuOpen = useContextMenuTarget((target) => target?.kind === "workspace" && target.value.workspaceId === row.workspaceId);
			const dragPreview = (0, _deepseek_ai_dsh_client_ui_primitives.useRowDragPreview)(Rows_module_css_default.dragPreview, DRAG_PREVIEW_PROPERTIES);
			const workspaceMenuTarget = row.workspaceId !== void 0 && row.cwd !== void 0 ? {
				workspaceId: row.workspaceId,
				path: row.cwd
			} : void 0;
			const ownRow = (0, react_jsx_runtime.jsxs)("div", {
				className: clsx(Rows_module_css_default.projectRow, menuOpen && Rows_module_css_default.menuOpen),
				"data-row-key": `workspace:${group.key}`,
				role: "treeitem",
				"aria-expanded": row.expanded,
				onClick: onToggle,
				...getTriggerProps(workspaceMenuTarget === void 0 ? void 0 : {
					kind: "workspace",
					value: {
						...workspaceMenuTarget,
						displayTitle: label
					}
				}),
				draggable: drag !== void 0,
				onDragStart: drag === void 0 ? void 0 : (e) => {
					e.dataTransfer.effectAllowed = "move";
					e.dataTransfer.setData("text/plain", row.key);
					drag.start();
					dragPreview.start(e);
				},
				onDragEnd: () => {
					if (dragPreview.clear()) drag?.end();
				},
				children: [
					(0, react_jsx_runtime.jsx)("span", {
						className: clsx(Rows_module_css_default.slot, Rows_module_css_default.folder, active && Rows_module_css_default.folderActive),
						children: row.expanded ? (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconFolderOpenRegular, {}) : (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconFolderCloseRegular, {})
					}),
					(0, react_jsx_runtime.jsx)("span", {
						className: clsx(Rows_module_css_default.slot, Rows_module_css_default.chevron),
						children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconTriangleRightFillRegular, { className: clsx(Rows_module_css_default.arrow, row.expanded && Rows_module_css_default.arrowOpen) })
					}),
					(0, react_jsx_runtime.jsx)("span", {
						className: Rows_module_css_default.projectText,
						children: (0, react_jsx_runtime.jsx)("span", {
							className: Rows_module_css_default.title,
							children: label
						})
					}),
					(0, react_jsx_runtime.jsxs)("span", {
						className: Rows_module_css_default.rowActions,
						children: [workspaceMenuTarget !== void 0 && (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: Rows_module_css_default.iconButton,
							"data-context-menu-trigger": true,
							"aria-label": t("actions.workspace.aria", { name: label }),
							"aria-haspopup": "menu",
							"aria-expanded": menuOpen,
							onClick: (event) => {
								event.stopPropagation();
								const rect = event.currentTarget.getBoundingClientRect();
								openWorkspaceMenu(workspaceMenuTarget.workspaceId, workspaceMenuTarget.path, label, {
									x: rect.left,
									y: rect.bottom
								}, "toggle");
							},
							children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconEllipsisOutlineRegular, {})
						}), access.create && (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
							label: t("actions.newSession"),
							shortcutKeys: newShortcut?.keys,
							side: "bottom",
							align: "end",
							delayMs: 500,
							portal: true,
							children: (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: Rows_module_css_default.iconButton,
								"aria-keyshortcuts": newShortcut?.aria,
								"aria-label": t("actions.newSession.aria", { name: label }),
								onClick: (e) => {
									e.stopPropagation();
									onCreate();
								},
								children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconNewChatOutlineRegular, { size: 14 })
							})
						})]
					})
				]
			});
			if (row.createdAt === void 0) return ownRow;
			return (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.HoverCard, {
				anchor: ownRow,
				content: (0, react_jsx_runtime.jsx)(WorkspaceHoverContent, {
					label: row.label,
					cwd: row.cwd === void 0 ? void 0 : abbreviateHomePath(row.cwd, home),
					createdAt: row.createdAt,
					t
				}),
				openDelayMs: 800,
				grouped: true,
				disabled: menuOpen,
				copyText: row.cwd,
				copyLabel: t("copy"),
				copiedLabel: t("hover.copied")
			});
		}
		/* v8 ignore next 3 -- closed-union backstop; only reached if the status is forged */
		function assertNever(value) {
			throw new Error(`unknown pending interaction: ${String(value)}`);
		}
		/**
		* Session status presentation; pending interaction is primary and live activity
		* outranks completion reminders.
		*/
		function sessionStatuses(node, t) {
			const subagents = node.runningSubagentCount === 0 ? void 0 : {
				state: "ongoing",
				label: t(node.runningSubagentCount === 1 ? "status.subagentsRunning.one" : "status.subagentsRunning.other", { n: node.runningSubagentCount })
			};
			let pending;
			switch (node.pendingInteraction) {
				case "approval":
					pending = {
						state: "warning",
						label: t("status.waitingApproval"),
						trailingLabel: t("status.compact.approval")
					};
					break;
				case "plan-review":
					pending = {
						state: "warning",
						label: t("status.planReview"),
						trailingLabel: t("status.compact.planReview")
					};
					break;
				case "question":
					pending = {
						state: "warning",
						label: t("status.waitingAnswer"),
						trailingLabel: t("status.compact.answer")
					};
					break;
				case void 0: break;
				/* v8 ignore next -- closed PendingInteractionStatus union */
				default: return assertNever(node.pendingInteraction);
			}
			if (pending !== void 0) return subagents === void 0 ? [pending] : [pending, subagents];
			if (node.running) {
				const primary = {
					state: "ongoing",
					label: t("status.running")
				};
				return subagents === void 0 ? [primary] : [primary, subagents];
			}
			if (subagents !== void 0) return [subagents];
			if (node.completed) return [{
				state: "done",
				label: t("status.completed")
			}];
			return [{
				state: "idle",
				label: t("status.idle")
			}];
		}
		/** Primary status dot plus every status's screen-reader label, shared by the search and session rows. */
		function SessionStatusDots({ statuses }) {
			return (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: statuses[0].state }), statuses.map((status) => (0, react_jsx_runtime.jsx)("span", {
				className: Rows_module_css_default.visuallyHidden,
				children: status.label
			}, status.label))] });
		}
		/** Non-interactive pinned-row marker; the enclosing row remains the only action. */
		function PinnedIndicator({ t }) {
			const label = t("row.pinned");
			return (0, react_jsx_runtime.jsx)("span", {
				className: Rows_module_css_default.pinIndicator,
				role: "img",
				"aria-label": label,
				title: label,
				children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconPinFillRegular, { size: 14 })
			});
		}
		/**
		* Hover-card body: full title, display working directory, relative time, the Session's own scheduled-task
		* section, and every relevant live status. The task section sits above the
		* status lines so they stay the card's trailing status line.
		*/
		function SessionHoverContent({ node, cwd, now, renderSlot, t }) {
			const statuses = sessionStatuses(node, t).filter((status) => !(node.archived && (status.state === "done" || status.state === "idle")));
			return (0, react_jsx_runtime.jsxs)("div", {
				className: Rows_module_css_default.hoverContent,
				children: [
					(0, react_jsx_runtime.jsx)("div", {
						className: Rows_module_css_default.hoverTitle,
						children: displayTitle(node, t)
					}),
					cwd !== void 0 && (0, react_jsx_runtime.jsx)("div", {
						className: Rows_module_css_default.hoverPath,
						children: cwd
					}),
					!node.blank && (0, react_jsx_runtime.jsx)("div", {
						className: Rows_module_css_default.hoverTime,
						children: hoverTimeLabel(node.updatedAt, now, t)
					}),
					renderSlot("sidebar.session.row.hover", { sessionId: node.id }),
					statuses.map((status) => (0, react_jsx_runtime.jsxs)("div", {
						className: Rows_module_css_default.hoverStatus,
						children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: status.state }), (0, react_jsx_runtime.jsx)("span", { children: status.label })]
					}, status.label)),
					node.archived && (0, react_jsx_runtime.jsxs)("div", {
						className: clsx(Rows_module_css_default.hoverStatus, Rows_module_css_default.hoverArchived),
						children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconArchiveOutlineRegular, { size: 14 }), (0, react_jsx_runtime.jsx)("span", { children: t("row.archived") })]
					})
				]
			});
		}
		/**
		* One flat search result: title, Workspace context, and optional content
		* excerpt. Search navigation opens the session only; it does not address an
		* event inside the conversation. Archived rows carry a hover unarchive
		* button, because search is where the filter surfaces them for recovery.
		* @param props.result - merged local/content search row.
		* @param props.currentId - selected session id.
		* @param props.onOpen - open the selected session.
		* @param props.onUnarchive - unarchive an archived result row.
		* @param props.useSessionAccess - the browser root's Session access Hook; the restore control
		* appears only while the snapshot allows `workspace/unarchiveSession` for that Session.
		* @param props.t - Workspace-browser translation seat.
		* @returns the result row.
		*/
		function SearchResultItem({ result, currentId, onOpen, onUnarchive, useSessionAccess, t }) {
			const selected = result.id === currentId;
			const canUnarchive = useSessionAccess(result.id, "workspace/unarchiveSession");
			const statuses = sessionStatuses(result, t);
			const primaryStatus = statuses[0];
			return (0, react_jsx_runtime.jsxs)("div", {
				className: clsx(Rows_module_css_default.searchResultRow, selected && Rows_module_css_default.selected, result.archived && Rows_module_css_default.archived),
				role: "treeitem",
				"aria-selected": selected,
				"aria-description": result.archived ? t("toast.archivedNotOpenable") : void 0,
				onClick: () => {
					onOpen(result.id);
				},
				children: [(0, react_jsx_runtime.jsxs)("span", {
					className: Rows_module_css_default.searchResultHeading,
					children: [
						(0, react_jsx_runtime.jsx)("span", {
							className: Rows_module_css_default.slot,
							children: !result.archived && primaryStatus.state !== "idle" && (0, react_jsx_runtime.jsx)(SessionStatusDots, { statuses })
						}),
						(0, react_jsx_runtime.jsx)("span", {
							className: Rows_module_css_default.searchResultTitle,
							children: result.title || t("session.untitled")
						}),
						result.archived && canUnarchive && (0, react_jsx_runtime.jsx)("span", {
							className: Rows_module_css_default.rowActions,
							children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
								label: t("actions.unarchive"),
								side: "bottom",
								align: "end",
								delayMs: 500,
								portal: true,
								children: (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: Rows_module_css_default.iconButton,
									"aria-label": t("menu.unarchiveSession"),
									onClick: (e) => {
										e.stopPropagation();
										onUnarchive(result.id);
									},
									children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconUnarchiveOutlineRegular, { size: 14 })
								})
							})
						})
					]
				}), (0, react_jsx_runtime.jsxs)("span", {
					className: Rows_module_css_default.searchResultMeta,
					children: [(0, react_jsx_runtime.jsx)("span", {
						className: Rows_module_css_default.searchResultWorkspace,
						children: result.workspace || t("group.ungrouped")
					}), result.snippet !== void 0 && (0, react_jsx_runtime.jsx)("span", {
						className: Rows_module_css_default.searchResultSnippet,
						children: result.snippet
					})]
				})]
			});
		}
		/**
		* One top-level 32px session row: leading 16px cell (status dot, or the
		* leading seat while the row's primary state is idle), title, relative time or
		* compact pending label, and the row actions menu. A row that owns a state dot
		* keeps that cell and renders no seat, so an ambient automation mark never
		* appears beside the row's own state dot. An archived row keeps the cell blank:
		* neither marker renders there, and its live status stays on the hover card.
		* The row accepts Tab focus and opens with unmodified Enter or Space; descendant controls
		* handle their own activation without opening the row.
		* @param props.node - derived session node.
		* @param props.currentId - selected session id (row highlight).
		* @param props.now - epoch ms for relative-time formatting.
		* @param props.onOpen - open a session by id.
		* @param props.onRenameRequest - open the rename dialog from a title double-click (id + current title);
		* called only after a single press on the title since the window last lost focus.
		* @param props.renderSlot - child-seat renderer for the row's action lists
		* (`sidebar.workspaces.session.menu.item` / `sidebar.workspaces.session.row.action`),
		* its leading and trailing decorations, and its hover-card section.
		* @param props.onReveal - scroll this row into view after search navigation, then acknowledge it.
		* @param props.drag - optional row-drag target wiring; blank rows, and rows whose access excludes
		* `workspace/insertSessionBefore`, cannot start a drag.
		* @param props.home - host account home for POSIX hover-path abbreviation.
		* @param props.useSessionAccess - the browser root's Session access Hook; the title double-click
		* renames only while it allows `session/rename`.
		* @param props.t - the browser root's locale seat.
		* @returns the session row.
		*/
		function SessionNodeItem({ node, currentId, now, onOpen, onRenameRequest, renderSlot, openSessionMenu, useContextMenuTarget, useContextMenu, onReveal, drag, home, useSessionAccess, openVolume, t }) {
			const { getTriggerProps } = useContextMenu();
			/* Earlier volumes stay folded: a conversation sealed many times must not
			   push the live rows apart, and only this one row reveals them. */
			const [volumesShown, setVolumesShown] = react.useState(false);
			const previous = node.previous ?? [];
			const row = node;
			const title = displayTitle(node, t);
			const selected = node.id === currentId;
			const statuses = sessionStatuses(node, t);
			const primaryStatus = statuses[0];
			const showStatus = primaryStatus.state !== "idle";
			const renamable = useSessionAccess(node.id, "session/rename");
			const reorderable = useSessionAccess(node.id, "workspace/insertSessionBefore");
			const draggable = drag !== void 0 && reorderable && !row.blank && !row.archived;
			const menuOpen = useContextMenuTarget((target) => target?.kind === "session" && target.value.sessionId === node.id);
			const dragPreview = (0, _deepseek_ai_dsh_client_ui_primitives.useRowDragPreview)(Rows_module_css_default.dragPreview, DRAG_PREVIEW_PROPERTIES);
			const rowRef = (0, react.useRef)(null);
			const titleRef = (0, react.useRef)(null);
			const renameArmed = (0, react.useRef)(false);
			const disarmRename = (0, react.useRef)(() => {
				renameArmed.current = false;
			}).current;
			const marquee = useTitleMarquee(titleRef);
			(0, react.useEffect)(() => {
				if (menuOpen || rowRef.current?.matches(":hover")) marquee.enter();
				else marquee.leave();
			}, [menuOpen, marquee]);
			(0, react.useEffect)(() => {
				if (onReveal === void 0) return;
				rowRef.current?.scrollIntoView({ block: "nearest" });
				onReveal();
			}, [onReveal]);
			const rowElement = (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.HoverCard, {
				anchor: (0, react_jsx_runtime.jsxs)("div", {
					ref: rowRef,
					"data-row-key": `session:${node.id}`,
					className: clsx(Rows_module_css_default.sessionRow, selected && Rows_module_css_default.selected, menuOpen && Rows_module_css_default.menuOpen, row.archived && Rows_module_css_default.archived, drag?.marker === "before" && Rows_module_css_default.dropBefore, drag?.marker === "after" && Rows_module_css_default.dropAfter),
					role: "treeitem",
					"aria-selected": selected,
					"aria-description": row.archived ? t("toast.archivedNotOpenable") : void 0,
					tabIndex: 0,
					onClick: () => {
						onOpen(node.id);
					},
					...getTriggerProps(row.blank ? void 0 : {
						kind: "session",
						value: {
							sessionId: node.id,
							displayTitle: row.title
						}
					}, { onKeyDown: (event) => {
						if (event.target !== event.currentTarget || event.key !== "Enter" && event.key !== " ") return;
						if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
						event.preventDefault();
						onOpen(node.id);
					} }),
					onPointerEnter: marquee.enter,
					onPointerLeave: () => {
						if (!menuOpen) marquee.leave();
					},
					draggable,
					onDragStart: !draggable ? void 0 : (e) => {
						e.dataTransfer.effectAllowed = "move";
						e.dataTransfer.setData("text/plain", node.id);
						drag.start();
						dragPreview.start(e);
					},
					onDragEnd: () => {
						if (dragPreview.clear()) drag?.end();
					},
					onDragOver: drag === void 0 ? void 0 : (e) => {
						if (!drag.active) return;
						e.preventDefault();
						e.dataTransfer.dropEffect = "move";
						drag.hover(rowHalf(e));
					},
					onDrop: drag === void 0 ? void 0 : (e) => {
						if (!drag.active) return;
						e.preventDefault();
						drag.drop(rowHalf(e));
					},
					children: [
						(0, react_jsx_runtime.jsx)("span", {
							className: Rows_module_css_default.slot,
							children: !row.archived && !row.blank && (showStatus ? (0, react_jsx_runtime.jsx)(SessionStatusDots, { statuses }) : renderSlot("sidebar.session.row.leading", { sessionId: node.id }))
						}),
						(0, react_jsx_runtime.jsx)("span", {
							ref: titleRef,
							className: Rows_module_css_default.title,
							onMouseDown: (e) => {
								if (e.detail !== 1) return;
								renameArmed.current = true;
								window.addEventListener("blur", disarmRename, { once: true });
							},
							onDoubleClick: row.blank || !renamable ? void 0 : (e) => {
								e.stopPropagation();
								if (!renameArmed.current) return;
								renameArmed.current = false;
								onRenameRequest(node.id, row.title);
							},
							children: title
						}),
						!row.blank && (0, react_jsx_runtime.jsxs)("span", {
							className: Rows_module_css_default.rowResting,
							children: [
								(0, react_jsx_runtime.jsx)("span", {
									className: clsx(Rows_module_css_default.time, primaryStatus.trailingLabel === void 0 && Rows_module_css_default.timestamp),
									"aria-hidden": primaryStatus.trailingLabel === void 0 ? void 0 : true,
									children: primaryStatus.trailingLabel ?? timeLabel(row.updatedAt, now, t)
								}),
								renderSlot("sidebar.session.row.trailing", { sessionId: node.id }),
								row.pinned && !row.archived && (0, react_jsx_runtime.jsx)(PinnedIndicator, { t })
							]
						}),
						previous.length > 0 && (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: clsx("psb-vol-toggle", volumesShown && "psb-vol-toggle-open"),
							"aria-expanded": volumesShown,
							"aria-label": t(volumesShown ? "volumes.hide" : "volumes.show", { n: previous.length }),
							title: t(volumesShown ? "volumes.hide" : "volumes.show", { n: previous.length }),
							onClick: (e) => {
								e.stopPropagation();
								setVolumesShown((shown) => !shown);
							},
							onPointerDown: (e) => { e.stopPropagation(); },
							children: (0, react_jsx_runtime.jsx)("svg", {
								viewBox: "0 0 16 16",
								width: 10,
								height: 10,
								fill: "none",
								stroke: "currentColor",
								strokeWidth: 1.8,
								strokeLinecap: "round",
								strokeLinejoin: "round",
								"aria-hidden": "true",
								children: (0, react_jsx_runtime.jsx)("path", { d: "M4 6l4 4 4-4" })
							})
						}),
						!row.blank && (0, react_jsx_runtime.jsxs)("span", {
							className: Rows_module_css_default.rowActions,
							onClick: (e) => {
								e.stopPropagation();
							},
							children: [(0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: Rows_module_css_default.iconButton,
								"aria-label": t("actions.session.aria", { name: title }),
								onPointerDown: (event) => {
									event.stopPropagation();
								},
								"data-context-menu-trigger": "",
								onClick: (event) => {
									event.currentTarget.focus({ preventScroll: true });
									const rect = event.currentTarget.getBoundingClientRect();
									openSessionMenu(node.id, row.title, {
										x: rect.left,
										y: rect.bottom
									}, "toggle");
								},
								children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconEllipsisOutlineRegular, {})
							}), (0, react_jsx_runtime.jsx)("span", {
								className: Rows_module_css_default.rowQuickActions,
								children: renderSlot("sidebar.workspaces.session.row.action", {
									sessionId: node.id,
									displayTitle: row.title
								})
							})]
						})
					]
				}),
				content: (0, react_jsx_runtime.jsx)(SessionHoverContent, {
					node,
					cwd: row.cwd === void 0 ? void 0 : abbreviateHomePath(row.cwd, home),
					now,
					renderSlot,
					t
				}),
				openDelayMs: 800,
				grouped: true,
				disabled: menuOpen || drag?.active === true,
				copyText: row.blank || row.title === "" ? void 0 : row.title,
				copyLabel: t("copy"),
				copiedLabel: t("hover.copied")
			});
			if (previous.length === 0) return rowElement;
			return (0, react_jsx_runtime.jsxs)("div", {
				className: "psb-vol-group",
				children: [rowElement, volumesShown && (0, react_jsx_runtime.jsx)("div", {
					className: "psb-vol-list",
					role: "group",
					children: previous.map((volume) => (0, react_jsx_runtime.jsx)("div", {
						className: "psb-vol-row",
						role: "treeitem",
						tabIndex: 0,
						title: volumeLabel(volume),
						"data-session-id": volume.id,
						onClick: () => { openVolume(volume.id); },
						onKeyDown: (event) => {
							if (event.key !== "Enter" && event.key !== " ") return;
							event.preventDefault();
							openVolume(volume.id);
						},
						onContextMenu: (event) => {
							event.preventDefault();
							openSessionMenu(volume.id, volumeLabel(volume), {
								x: event.clientX,
								y: event.clientY
							});
						},
						children: [(0, react_jsx_runtime.jsx)("span", {
							className: "psb-vol-mark",
							"aria-hidden": "true"
						}), (0, react_jsx_runtime.jsx)("span", {
							className: "psb-vol-title",
							children: volumeLabel(volume)
						})]
					}, volume.id))
				})]
			});
		}
		//#endregion
		//#region lib/types/client/path-suffix.js
		/** Path suffixes that tell same-titled Workspaces apart. */
		/**
		* Map each Workspace whose display title another listed Workspace shares to
		* the shortest run of trailing path segments that no other same-titled
		* Workspace's path ends with, keeping the path's own separators. Workspaces
		* with a unique title get no entry.
		* @param workspaces - id, display title, and canonical path of each listed Workspace.
		* @returns distinguishing suffix by Workspace id.
		*/
		function distinguishingPathSuffixes(workspaces) {
			const rows = workspaces.map((workspace) => ({
				...workspace,
				parts: workspace.path.split(/([\\/])/)
			}));
			const suffix = (parts, count) => parts.slice(-(2 * count - 1)).join("");
			const suffixes = /* @__PURE__ */ new Map();
			for (const row of rows) {
				const peers = rows.filter((other) => other !== row && other.title === row.title);
				if (peers.length === 0) continue;
				let count = 1;
				while (2 * count - 1 < row.parts.length && (suffix(row.parts, count) === "" || peers.some((peer) => suffix(peer.parts, count) === suffix(row.parts, count)))) count++;
				suffixes.set(row.id, suffix(row.parts, count));
			}
			return suffixes;
		}
		//#endregion
		//#region \0dsh-css:/home/runner/work/deepseek-harness/deepseek-harness/packages/client/ui-workspace/src/client/WorkspacePicker.module.css.mjs
		const css = "._G5b-a_modalAction{min-width:72px}._G5b-a_modalError,._G5b-a_menuStatus{margin-top:8px;font-size:12px;line-height:18px}._G5b-a_modalError{color:var(--dsw-alias-state-error-primary)}._G5b-a_menuStatus,._G5b-a_pathSuffix{color:var(--dsw-alias-label-secondary)}._G5b-a_disambiguated{gap:4px;min-width:0;display:flex}._G5b-a_title,._G5b-a_pathSuffix{text-overflow:ellipsis;min-width:0;overflow:hidden}._G5b-a_pathSuffix{flex:none;max-width:75%}";
		const tagId = "@yf-river/dsh-pinned-sessions/WorkspacePicker.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@yf-river/dsh-pinned-sessions";
			tag.dataset.pluginCss = tagId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		var WorkspacePicker_module_css_default = {
			"disambiguated": "_G5b-a_disambiguated",
			"menuStatus": "_G5b-a_menuStatus",
			"modalAction": "_G5b-a_modalAction",
			"modalError": "_G5b-a_modalError",
			"pathSuffix": "_G5b-a_pathSuffix",
			"title": "_G5b-a_title"
		};
		//#endregion
		//#region lib/types/client/WorkspacePicker.js
		const ADD_WORKSPACE = "::add-workspace";
		/**
		* Render the pick menu plus the adoption error dialog.
		* @param props - owner-controlled flow props.
		* @returns menu + dialog elements.
		*/
		function WorkspacePickFlow({ t, open, anchorRef, useWorkspaces, createWorkspace, useDirectoryFlow, renderDirectoryFlow, onPick, onClose, addOnly = false, onBusyChange, side = "bottom", selectedId }) {
			const workspaceSnapshot = useWorkspaces((state) => state);
			const workspaces = workspaceSnapshot.items;
			const getAnchorRect = (0, react.useCallback)(() => anchorRef?.current?.getBoundingClientRect() ?? null, [anchorRef]);
			const [errorOpen, setErrorOpen] = (0, react.useState)(false);
			const [modalError, setModalError] = (0, react.useState)(null);
			const [flowOpen, setFlowOpen] = (0, react.useState)(false);
			const [pickingFolder, setPickingFolder] = (0, react.useState)(false);
			const flowBusy = flowOpen || pickingFolder;
			(0, react.useEffect)(() => {
				onBusyChange?.(flowBusy);
			}, [flowBusy, onBusyChange]);
			const flowAvailable = useDirectoryFlow((occupied) => occupied);
			(0, react.useEffect)(() => {
				if (flowOpen && !flowAvailable) setFlowOpen(false);
			}, [flowOpen, flowAvailable]);
			const addEntries = flowAvailable ? [{
				id: ADD_WORKSPACE,
				label: t("menu.addWorkspace"),
				icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconPlusOutlineRegular, { size: 16 }),
				disabled: flowBusy
			}] : [];
			const pinAdd = !addOnly && workspaces.length > 0;
			const defaultWorkspaceName = t("workspace.defaultName");
			const listed = (0, react.useMemo)(() => {
				if (!pinAdd) return [];
				const rows = workspaces.map((workspace) => ({
					id: workspace.workspaceId,
					title: workspaceDisplayTitle(workspace.title, defaultWorkspaceName),
					path: workspace.path
				}));
				const suffixes = distinguishingPathSuffixes(rows);
				return rows.map((row) => ({
					...row,
					suffix: suffixes.get(row.id)
				}));
			}, [
				pinAdd,
				workspaces,
				defaultWorkspaceName
			]);
			const items = pinAdd ? listed.map(({ id, title, path, suffix }) => ({
				id,
				label: suffix === void 0 ? title : (0, react_jsx_runtime.jsxs)("span", {
					className: WorkspacePicker_module_css_default.disambiguated,
					title: path,
					children: [
						(0, react_jsx_runtime.jsx)("span", {
							className: WorkspacePicker_module_css_default.title,
							children: title
						}),
						" ",
						(0, react_jsx_runtime.jsx)("span", {
							className: WorkspacePicker_module_css_default.pathSuffix,
							children: suffix
						})
					]
				}),
				icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconFolderCloseRegular, { size: 16 }),
				disabled: flowBusy
			})) : addEntries;
			const menuIsEmpty = items.length === 0;
			const closeModal = () => {
				setErrorOpen(false);
				setModalError(null);
			};
			/** Adopt a picked directory; failures land in the folder-error dialog (Choose again reopens the flow). */
			const adoptDirectory = (path) => createWorkspace({ path }).then((workspace) => {
				setFlowOpen(false);
				onPick(workspace.workspaceId);
			}).catch((reason) => {
				setModalError(reason instanceof Error ? reason.message : String(reason));
				setFlowOpen(false);
				setErrorOpen(true);
			});
			const openDirectoryFlow = (0, react.useCallback)(() => {
				onClose();
				setErrorOpen(false);
				setModalError(null);
				setFlowOpen(true);
			}, [onClose]);
			const listSettled = addOnly || workspaceSnapshot.phase === "ready";
			const addIsTheOnlyEntry = !pinAdd && listSettled && addEntries.length === 1;
			(0, react.useEffect)(() => {
				if (open && addIsTheOnlyEntry && !flowBusy) openDirectoryFlow();
			}, [
				open,
				addIsTheOnlyEntry,
				flowBusy,
				openDirectoryFlow
			]);
			/** Owner side of the flow conversation: adopt keeps the flow open (busy) until the Host answers. */
			const flowOwner = {
				open: flowOpen,
				busy: pickingFolder,
				onPicked: (path) => {
					setPickingFolder(true);
					adoptDirectory(path).finally(() => {
						setPickingFolder(false);
					});
				},
				onCancel: () => {
					setFlowOpen(false);
				},
				onError: (message) => {
					setFlowOpen(false);
					setModalError(message);
					setErrorOpen(true);
				}
			};
			const handleSelect = (id) => {
				if (id === ADD_WORKSPACE) {
					openDirectoryFlow();
					return;
				}
				onPick(id);
			};
			return (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Menu, {
					open: open && !addIsTheOnlyEntry && !menuIsEmpty,
					anchor: null,
					items,
					...pinAdd ? { footer: addEntries } : {},
					selectedId,
					onSelect: handleSelect,
					onClose,
					side,
					portal: true,
					getAnchorRect
				}),
				open && !addIsTheOnlyEntry && !menuIsEmpty && workspaceSnapshot.phase === "pending" && (0, react_jsx_runtime.jsx)("div", {
					className: WorkspacePicker_module_css_default.menuStatus,
					role: "status",
					children: t("picker.loading")
				}),
				renderDirectoryFlow(flowOwner),
				(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Modal, {
					open: errorOpen,
					onClose: closeModal,
					closeLabel: t("close"),
					title: t("folderError.title"),
					footer: (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline",
						className: WorkspacePicker_module_css_default.modalAction,
						onClick: closeModal,
						children: t("cancel")
					}), (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "primary",
						className: WorkspacePicker_module_css_default.modalAction,
						disabled: !flowAvailable,
						onClick: openDirectoryFlow,
						children: t("folderError.retry")
					})] }),
					children: (0, react_jsx_runtime.jsx)("div", {
						className: WorkspacePicker_module_css_default.modalError,
						role: "alert",
						children: modalError
					})
				})
			] });
		}
		/**
		* The conversation empty-state registration: adapts the owner share to the
		* core flow (all state and semantics live in the flow / the owner).
		* @param props - empty-state slot props (owner share + injected creation callback).
		* @returns the flow element.
		*/
		function WorkspacePicker({ open, anchorRef, useWorkspaces, selectedId, onPick, onClose, createWorkspace, useDirectoryFlow, renderSlot, t }) {
			return (0, react_jsx_runtime.jsx)(WorkspacePickFlow, {
				t,
				open,
				anchorRef,
				useWorkspaces,
				createWorkspace,
				useDirectoryFlow,
				renderDirectoryFlow: (owner) => renderSlot("conversation.hero.workspace.directoryFlow", owner),
				selectedId,
				onPick,
				onClose
			});
		}
		//#endregion
		//#region lib/types/client/rows/Pinboard.js
		/**
		* Pinned-session board rendered above the Workspace section header: the
		* one addition this bundle makes to the shipped browser.
		*
		* It projects the registry-global pin set the Workspace Controller already
		* streams, so a pin is reachable without expanding its Workspace group. It
		* holds no state of its own and persists nothing: pin and unpin stay in the
		* shipped Session context menu, which this board raises through the same
		* `openSessionMenu` the shipped rows use. A row therefore inherits every
		* built-in action (pin, unpin, rename, archive, fork, copy id) with no
		* duplicated logic here.
		*/
		/**
		* Render the folded-rail entry for the pinned board.
		*
		* The dedicated Mobile layout renders this sidebar as a 56px icon rail while
		* the drawer is closed, so the full board has no width to occupy. The rail
		* still owes pinned Sessions an entry point: this renders one icon plus the
		* pinned count, and opening it asks the owner to expand the drawer, where the
		* full board mounts. Without it a pinned Session is unreachable on a phone
		* until the user happens to open the drawer.
		* @param props - Pin count source, the owner's expand callback, and translator.
		* @returns the rail entry, or null while nothing is pinned.
		*/
		function RailPinEntry({ useWorkspaces, expandSidebar, t }) {
			const pinnedSessionIds = useWorkspaces((state) => state.pinnedSessionIds);
			const count = pinnedSessionIds.length;
			if (count === 0) return null;
			const label = t("pinned.railOpen");
			return (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				className: "psb-rail",
				title: label,
				"aria-label": `${label} (${count})`,
				onClick: () => expandSidebar?.(),
				children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconPinFillRegular, { size: 18 }, "glyph"), (0, react_jsx_runtime.jsx)("span", {
					className: "psb-rail-count",
					"aria-hidden": "true",
					children: count
				}, "count")]
			});
		}

		/**
		* Render the pinned board.
		* @param props - Workspace and Session selector hooks, the shared row
		*   opener and menu raiser, and the bound translator.
		* @returns the board, or null while nothing is pinned.
		*/
		/**
		* Previous volumes of one conversation, newest first.
		*
		* A seal links its new volume to the old one through `parentSession`, and
		* retires the old volume by archiving it. Walking that link from the live
		* volume recovers the chain without any plugin-owned index: the newest
		* volume carries the bare title and every earlier one carries its seal date.
		* @param sessionId - the live volume.
		* @param byId - every Session summary the client knows.
		* @param archived - the archived id set.
		* @returns the earlier volumes, nearest first.
		*/
		const VOLUME_TITLE = /\s\d{4}-\d{2}-\d{2}$/;
		/**
		* The printed name of one earlier volume.
		*
		* The seal renames the retired volume in its log, but a Session list serves
		* an idle volume from its projection checkpoint, which can lag that rename.
		* The date is therefore derived here as well: a title that already carries
		* its seal date prints as it is, and one that does not takes the date of the
		* volume's own last write, which is when it was sealed.
		* @param volume - the earlier volume's listing row.
		* @returns the name to print.
		*/
		function volumeLabel(volume) {
			const base = (volume.title?.trim() ?? "") || volume.displayTitle || volume.id;
			if (VOLUME_TITLE.test(base)) return base;
			if (!volume.updatedAt) return base;
			const at = new Date(volume.updatedAt);
			const month = String(at.getMonth() + 1).padStart(2, "0");
			const day = String(at.getDate()).padStart(2, "0");
			return `${base} ${at.getFullYear()}-${month}-${day}`;
		}
		function previousVolumes(sessionId, byId, archived) {
			const out = [];
			const seen = new Set([sessionId]);
			let current = byId[sessionId];
			while (current?.parentId !== void 0 && !seen.has(current.parentId)) {
				const parent = byId[current.parentId];
				if (parent === void 0) break;
				seen.add(parent.id);
				/* Only a sealed ancestor is a retired volume: an ordinary fork shares
				   the link but is a separate conversation, not history. A seal dates
				   the old volume's title and archives it; restoring one to read it
				   clears the archive but keeps the date. */
				if (archived.has(parent.id) || VOLUME_TITLE.test(parent.title ?? parent.displayTitle ?? "")) out.push(parent);
				current = parent;
			}
			return out;
		}
		function Pinboard({ useWorkspaces, useSessions, useSessionStatus, open, openSessionMenu, useStore, actions, pin, unpin, home, renderSlot, layoutReady, t }) {
			const pinnedSessionIds = useWorkspaces((state) => state.pinnedSessionIds);
			const archivedSessionIds = useWorkspaces((state) => state.archivedSessionIds);
			const workspacePhase = useWorkspaces((state) => state.phase);
			const byId = useSessions((state) => state.byId);
			const sessionPhase = useSessions((state) => state.phase);
			/* `runningChildCount` reads exactly two fields; select only those so the
			   board does not re-render on every unrelated session-list change. */
			const projectionsBySession = useSessions((state) => state.projectionsBySession);
			const list = (0, react.useMemo)(() => ({ projectionsBySession, byId }), [projectionsBySession, byId]);
			const currentId = useSessions((state) => {
				for (const id of Object.keys(state.byId)) if ((state.byId[id].retainedBy.mainView ?? 0) > 0) return id;
				return void 0;
			});
			// Layout fields are read with defaults: a store written by an earlier
			// version of this bundle has no pinboard keys at all.
			const order = useStore((s) => s.pinboardOrder ?? []);
			const groups = useStore((s) => s.pinboardGroups ?? []);
			const members = useStore((s) => s.pinboardGroupMembers ?? {});
			const slotMemory = useStore((s) => s.pinboardSlotMemory ?? {});
			const looseCollapsed = useStore((s) => s.looseCollapsed === true);
			const [dragging, setDragging] = react.useState(null);
			/* The drag source also lives in a ref: `onDrop` runs on a later event than
			   `onDragStart`, but a handler captured before React re-rendered would
			   still read the stale state, and the group drop would silently no-op.
			   The group the drag started in travels with it for the same reason: a
			   drop inside the same group must reorder that group's member array,
			   while a drop outside it is a global reorder or a regroup. */
			const dragSource = react.useRef(null);
			const dragGroup = react.useRef(null);
			/* The whole board is one drop container. Keeping a ref to it lets one
			   handler resolve the landing point from the pointer, so rows, group
			   labels, gaps and the header all agree on where a drop will land. */
			const boardRef = react.useRef(null);
			const groupLabelDown = react.useRef(null);
			const [over, setOver] = react.useState(null);
			/* Briefly marks the row that just landed, so the drop is acknowledged.
			   Cleared by a timer rather than kept: it is an animation trigger, not state. */
			const [landedId, setLandedId] = react.useState(null);
			const [adding, setAdding] = react.useState(false);
			const [draft, setDraft] = react.useState("");
			/* Unified per-Session UI status. `running` alone cannot tell "working" from
			   "stopped and waiting for me", which is the distinction that matters when
			   several Sessions run at once. */
			const statuses = useSessionStatus((s) => s);
			const archived = (0, react.useMemo)(() => new Set(archivedSessionIds), [archivedSessionIds]);
			/* The two layout effects below may only write once the board has real data:
			   the pin set, the archive set and every Session summary (sealed-parent
			   lookup) must be Host-confirmed, and the shared layout itself must have
			   answered at least once so a stale localStorage copy is never pushed
			   over a newer Host record. */
			const boardReady = layoutReady === true && pinnedSessionIds.length > 0 && workspacePhase === "ready" && sessionPhase === "ready";
			/* Clean the layout once the pin set, the archive set and every Session
			   summary are known. Waiting only for a non-empty pin set was not
			   enough: the pin set can arrive before the Session list, and then a
			   sealed parent volume still in the layout looks dead and is dropped
			   before its successor can prove it is an ancestor — the live volume
			   falls to the end of the ungrouped bucket. boardReady is the one gate
			   both this cleanup and the order backfill share, and it also waits for
			   the Host layout itself so neither pushes a local snapshot the Host
			   has not answered yet. done keeps this to one attempt per mount. */
			const prunedRef = react.useRef(false);
			react.useEffect(() => {
				if (prunedRef.current || pinnedSessionIds.length === 0 || !boardReady) return;
				prunedRef.current = true;
				const before = { pinboardOrder: order, pinboardGroups: groups, pinboardGroupMembers: members };
				const pruned = prunePinboardLayout(before, pinnedSessionIds, byId, archived);
				/* Identity is the "already clean" signal: the helper returns its input
				   untouched when nothing had to be dropped. */
				if (pruned === before) return;
				actions.replacePinboardLayout(pruned);
			}, [boardReady, pinnedSessionIds, byId, archived, order, groups, members, actions]);
			/* Pin every visible row's position into the record. Rows the record does
			   not mention are drawn after the recorded ones in Host pin-set order, and
			   that order shifts whenever a Session is pinned or unpinned — so such a
			   row could change place across a reload without the user touching it.
			   Recording the order the board draws right now makes the record the one
			   source of truth, and settles once nothing is missing. This also waits
			   for boardReady: before the Host layout arrives, a locally missing id is
			   only "missing from this browser", and appending it would write the
			   stale local order over the Host's. */
			react.useEffect(() => {
				if (pinnedSessionIds.length === 0 || !boardReady) return;
				const recorded = new Set(order);
				/* The same ancestor-to-live redirect the board renders with: a sealed
				   conversation keeps its retired ancestor id recorded, and the live
				   volume must take that slot over in place. Appending the live id
				   instead would leave both ids in the Host record and move the row
				   to the end. */
				const pinned = new Set(pinnedSessionIds);
				const successors = new Map();
				const adopted = new Set();
				for (const id of pinnedSessionIds) {
					for (const volume of previousVolumes(id, byId, archived)) {
						if (pinned.has(volume.id) || successors.has(volume.id)) continue;
						if (adopted.has(id)) continue;
						successors.set(volume.id, id);
						adopted.add(id);
					}
				}
				const replaced = new Map();
				for (const [volumeId, liveId] of successors) {
					if (recorded.has(volumeId)) replaced.set(volumeId, liveId);
				}
				const missing = pinnedSessionIds.filter((id) => !recorded.has(id));
				if (replaced.size === 0 && missing.length === 0) return;
				const nextOrder = [];
				const seen = new Set();
				for (const id of order) {
					const target = replaced.get(id) ?? id;
					if (seen.has(target)) continue;
					seen.add(target);
					nextOrder.push(target);
				}
				for (const id of missing) {
					const target = replaced.get(id) ?? id;
					if (seen.has(target)) continue;
					seen.add(target);
					nextOrder.push(target);
				}
				const next = { pinboardOrder: nextOrder };
				if (replaced.size > 0) {
					next.pinboardGroupMembers = Object.fromEntries(Object.entries(members).map(([group, ids]) => {
						const out = [];
						for (const id of ids ?? []) {
							const target = replaced.get(id) ?? id;
							if (!out.includes(target)) out.push(target);
						}
						return [group, out];
					}).filter(([, ids]) => ids.length > 0));
					const nextSlots = {};
					for (const [id, slot] of Object.entries(slotMemory)) nextSlots[replaced.get(id) ?? id] = slot;
					next.pinboardSlotMemory = nextSlots;
				}
				actions.replacePinboardLayout(next);
			}, [boardReady, pinnedSessionIds, order, members, slotMemory, byId, archived, actions]);
			const rows = (0, react.useMemo)(() => {
				const projected = [];
				for (const sessionId of pinnedSessionIds) {
					const summary = byId[sessionId];
					if (summary === void 0) continue;
					if (summary.blank && summary.id !== currentId) continue;
					const status = statuses.get(summary.id);
					const kind = status?.pendingInteraction?.kind;
					/* Three distinct facts, in priority order:
					   - waiting: the run is blocked on a human answer (approval, question,
					     plan review). This is the only state that needs action.
					   - running: still working, nothing for the user to do.
					   - done: finished elsewhere and not yet acknowledged. */
					const waiting = kind === "approval" || kind === "question" || kind === "plan-review";
					const running = (status?.running ?? summary.running) === true;
					const done = !waiting && !running && status?.completionUnread === true;
					projected.push({
						id: summary.id,
						title: summary.blank ? t("session.new") : (summary.title?.trim() ?? "") || summary.displayTitle || summary.id,
						archived: archived.has(summary.id),
						waiting,
						waitingKind: waiting ? kind : undefined,
						running: !waiting && running,
						done,
						/* The board is pinned Sessions, and which project a Session belongs
						   to is the one fact its title never carries. Keep the raw cwd on
						   the row so the hover card can print it, and the timestamp its
						   relative-time line needs. */
						updatedAt: summary.updatedAt,
						/* The hover card renders a running-subagent line whenever this is a
						   number, so it must be the real count rather than a missing field:
						   `undefined` fell through to a literal "undefined subagents". */
						runningSubagentCount: runningChildCount(list, summary.id, statuses),
						/* The card reads the interaction kind by name; the board already
						   resolved it into `waitingKind`. */
						pendingInteraction: waiting ? kind : void 0,
						...summary.cwd === void 0 || summary.cwd === "" ? {} : { cwd: summary.cwd }
					});
				}
				return projected;
			}, [pinnedSessionIds, byId, archived, currentId, statuses, t]);
			/* A sealed conversation changes its Session id, so the layout still names
			   the retired volume in the slot the user chose for it. Every pinned row
			   therefore answers for its own ancestors: an id the pin set has dropped
			   in favour of that row means this row, which puts the new volume back in
			   the same place instead of at the end of the ungrouped bucket. */
			const successors = (0, react.useMemo)(() => {
				const pinned = new Set(pinnedSessionIds);
				const map = new Map();
				/* One live volume may be the successor of several retired ones, and the
				   retired ids are never pruned from the layout. Redirecting them all
				   onto that volume put the same id at several positions in one group;
				   `grouped` then kept the first copy and dropped the real row, so a
				   drag across it moved a slot nothing rendered. Each live volume now
				   inherits at most one ancient slot. */
				const adopted = new Set();
				for (const sessionId of pinnedSessionIds) {
					for (const volume of previousVolumes(sessionId, byId, archived)) {
						if (pinned.has(volume.id) || map.has(volume.id)) continue;
						if (adopted.has(sessionId)) continue;
						map.set(volume.id, sessionId);
						adopted.add(sessionId);
					}
				}
				return map;
			}, [pinnedSessionIds, byId, archived]);
			/* Same redirect as `renamedMembers`; `ordered` already skips a repeated id, but
			   de-duplicating here keeps the two lists describing the same sequence. */
			const renamedOrder = (0, react.useMemo)(() => {
				const seen = new Set();
				const out = [];
				for (const id of order) {
					const target = successors.get(id) ?? id;
					if (seen.has(target)) continue;
					seen.add(target);
					out.push(target);
				}
				return out;
			}, [order, successors]);
			/* De-duplicate after redirecting retired ids: a sealed conversation keeps its
			   old volume in the layout, so the redirect can land on a row that is also
			   listed by its own id. `grouped` keeps the first occurrence it meets, which
			   meant the second copy was silently skipped and the row froze in place while
			   a drag moved the slot nobody rendered. */
			const renamedMembers = (0, react.useMemo)(() => Object.fromEntries(Object.entries(members)
				.map(([group, ids]) => {
					const seen = new Set();
					const out = [];
					for (const id of ids) {
						const target = successors.get(id) ?? id;
						if (seen.has(target)) continue;
						seen.add(target);
						out.push(target);
					}
					return [group, out];
				})), [members, successors]);
			// The custom order only positions rows that are still pinned. Every id
			// the pin set no longer contains is skipped, and any pinned row the
			// order does not mention yet (a fresh pin) follows in Host pin order.
			const ordered = (0, react.useMemo)(() => {
				const byIdMap = new Map(rows.map((row) => [row.id, row]));
				const placed = [];
				const seen = new Set();
				for (const id of renamedOrder) {
					const row = byIdMap.get(id);
					if (row === void 0 || seen.has(id)) continue;
					seen.add(id);
					placed.push(row);
				}
				for (const row of rows) if (!seen.has(row.id)) placed.push(row);
				return placed;
			}, [rows, renamedOrder]);
			const grouped = (0, react.useMemo)(() => {
				const claimed = new Set();
				const buckets = groups.map((group) => {
					const ids = renamedMembers[group.id] ?? [];
					const bucketRows = [];
					for (const id of ids) {
						const row = ordered.find((candidate) => candidate.id === id);
						if (row === void 0 || claimed.has(id)) continue;
						claimed.add(id);
						bucketRows.push(row);
					}
					return {
						group,
						rows: bucketRows
					};
				});
				const loose = ordered.filter((row) => !claimed.has(row.id));
				return {
					buckets,
					loose
				};
			}, [groups, renamedMembers, ordered]);
			/**
			* The Session a drag belongs to, whether the board started it or the shipped
			* Workspace list did. The shipped rows register their own drag state, which
			* this component never sees, but they do write the Session id into
			* `dataTransfer`, and that is what makes an outside drop work.
			* @param event - the drag event.
			* @returns the Session id, or null when the payload carries none.
			*/
			/**
			* Whether a drag carries a Session id at all.
			*
			* The HTML drag-and-drop spec protects the payload during `dragover`:
			* `getData` returns the empty string until `drop` runs, so a `dragover`
			* handler can only inspect `dataTransfer.types`. Gating `preventDefault`
			* on `getData` therefore left the browser convinced no drop target existed
			* and it never fired `drop` at all.
			* @param event - the drag event.
			* @returns true when the drag is ours or carries a text payload.
			*/
			const acceptsDrag = (event) => {
				if (dragSource.current !== null) return true;
				const types = event.dataTransfer?.types;
				if (types === undefined || types === null) return false;
				if (typeof types.includes === "function") return types.includes("text/plain");
				/* Older browsers expose DOMStringList, which uses contains(). */
				return typeof types.contains === "function" ? types.contains("text/plain") : false;
			};
			/**
			* The Session a drag belongs to. Only `drop` may read the payload, so this
			* is called from drop handlers alone; drag-over handlers ask
			* {@link acceptsDrag} instead.
			* @param event - the drop event.
			* @returns the Session id, or null when the payload carries none.
			*/
			const externalSource = (event) => {
				if (dragSource.current !== null) return dragSource.current;
				try {
					const value = event.dataTransfer?.getData("text/plain");
					return typeof value === "string" && value !== "" ? value : null;
				} catch {
					return null;
				}
			};
			/* `text/plain` is also how the shipped Workspace header rows advertise
			   themselves, with a `workspace:<key>` value rather than a Session id.
			   Only a known Session id may reach the layout. */
			const validSessionId = (id) => typeof id === "string" && id !== "" && byId[id] !== void 0;
			/** One row's landing slot, expressed in the board's own ids. */
			const landingFromRow = (row, clientY) => {
				const block = row.closest?.(".psb-group-block[data-group-id]");
				const attr = block?.getAttribute("data-group-id");
				const groupId = attr === void 0 || attr === null || attr === "__loose__" ? null : attr;
				const rect = row.getBoundingClientRect();
				return {
					kind: "row",
					rowId: row.getAttribute("data-session-id"),
					groupId,
					place: clientY > rect.top + rect.height / 2 ? "after" : "before"
				};
			};
			/**
			* The single source of truth for "where will this drop land".
			*
			* Previously every row, group block, group label and the ungrouped block
			* kept its own `over` state; a group block's bubbled dragover overwrote the
			* row's precise slot, and the containers between them had no handler at
			* all, so a drop released in a gap was silently discarded. Resolving from
			* the pointer once, in the board's capture phase, makes the blue marker
			* and the committed move describe the same slot.
			* @param event - a dragover or drop event carrying client coordinates.
			* @returns a landing descriptor, or null while the board is unmounted.
			*/
			const resolveLanding = (event) => {
				const container = boardRef.current;
				if (container === null) return null;
				const el = document.elementFromPoint(event.clientX, event.clientY);
				const inside = el !== null && container.contains(el);
				const row = el?.closest?.(".psb-row[data-session-id]");
				if (inside && row !== null && row !== void 0) return landingFromRow(row, event.clientY);
				if (inside) {
					const block = el?.closest?.(".psb-group-block[data-group-id]");
					if (block !== null && block !== void 0) {
						const rows = [...block.querySelectorAll(".psb-row[data-session-id]")];
						const first = rows[0];
						const last = rows[rows.length - 1];
						const blockRect = block.getBoundingClientRect();
						/* The block's own padding and border sit just under its last row.
						   A pointer there is past every row, so it means "after the last
						   row" — reading it as a label drop used to insert at the top. */
						if (last !== void 0 && event.clientY >= last.getBoundingClientRect().bottom) {
							return landingFromRow(last, last.getBoundingClientRect().bottom + 1);
						}
						/* Dropping on a label/hint inserts at the top of that group. */
						if (first !== null && first !== void 0) return landingFromRow(first, blockRect.top - 1);
						const attr = block.getAttribute("data-group-id");
						return attr === "__loose__" ? { kind: "loose" } : { kind: "group", groupId: attr };
					}
				}
				/* Dead zone: header, list padding, the gap between group blocks, or a
				   hover-card popup sitting over the board. Snap to the nearest row so
				   there is always a precise, visible slot instead of a silent no-op. */
				let best = null;
				let bestDist = Infinity;
				for (const candidate of container.querySelectorAll(".psb-row[data-session-id]")) {
					const rect = candidate.getBoundingClientRect();
					const dist = event.clientY < rect.top ? rect.top - event.clientY : event.clientY > rect.bottom ? event.clientY - rect.bottom : 0;
					if (dist < bestDist) {
						bestDist = dist;
						best = candidate;
					}
				}
				if (best !== null) return landingFromRow(best, event.clientY);
				return { kind: "loose" };
			};
			/**
			* The board's bottom edge sits directly above the Workspace list, so a drag
			* aimed just past the last ungrouped row leaves the container and every
			* board handler stops firing: no marker, no `drop`, and the row snaps back
			* with nothing to explain why. A document-level listener keeps the band
			* below the board inside the board's drop area, resolving to the last row
			* so the release lands at the end of the ungrouped bucket.
			*/
			const BELOW_BOARD_SLACK = 32;
			const belowBoardLanding = (event) => {
				const container = boardRef.current;
				if (container === null || !acceptsDrag(event)) return null;
				const el = document.elementFromPoint(event.clientX, event.clientY);
				if (el !== null && container.contains(el)) return null;
				const rect = container.getBoundingClientRect();
				if (event.clientX < rect.left || event.clientX > rect.right) return null;
				if (event.clientY <= rect.bottom || event.clientY > rect.bottom + BELOW_BOARD_SLACK) return null;
				const last = [...container.querySelectorAll(".psb-row[data-session-id]")].pop();
				if (last === void 0) return { kind: "loose" };
				return landingFromRow(last, last.getBoundingClientRect().bottom + 1);
			};
			const commitOrder = (sessionId, targetId, place) => {
				actions.movePinnedSession(sessionId, targetId, place, rows.map((row) => row.id));
			};
			const assign = async (sessionId, groupId) => {
				/* Grouping only makes sense for a row the board renders, and the board
				   renders the pin set. Wait for the Host pin before writing the layout:
				   otherwise the layout names an id the board cannot draw yet, and a
				   concurrent push can persist a membership for an unpinned Session. */
				if (groupId !== null && !pinnedSessionIds.includes(sessionId)) {
					try {
						await pin(sessionId);
					} catch (reason) {
						console.warn("pinned-sessions: pin rejected on drop:", reason);
						return false;
					}
				}
				actions.setPinboardGroupOf(sessionId, groupId);
				return true;
			};
			/** Commit exactly the slot the marker advertised. */
			const applyLanding = async (landing, source, from) => {
				if (landing === null || source === null) return false;
				if (landing.kind === "row") {
					if (source === landing.rowId) return false;
					if (landing.groupId === null) {
						if (!await assign(source, null)) return false;
						commitOrder(source, landing.rowId, landing.place);
					} else if (from === landing.groupId) {
						actions.movePinnedWithinGroup(landing.groupId, source, landing.rowId, landing.place);
					} else {
						if (!await assign(source, landing.groupId)) return false;
						actions.movePinnedWithinGroup(landing.groupId, source, landing.rowId, landing.place);
					}
					return true;
				}
				if (landing.kind === "group") return assign(source, landing.groupId);
				if (landing.kind === "loose") return assign(source, null);
				return false;
			};
			const clearDrag = () => {
				dragSource.current = null;
				dragGroup.current = null;
				setDragging(null);
				setOver(null);
			};
			/** `dragover` fires continuously; only re-render when the slot really moves. */
			const sameLanding = (a, b) => {
				if (a === b) return true;
				if (a === null || b === null || a.kind !== b.kind) return false;
				if (a.kind === "row") return a.rowId === b.rowId && a.place === b.place && a.groupId === b.groupId;
				return a.groupId === b.groupId;
			};
			react.useEffect(() => {
				if (landedId === null) return void 0;
				const timer = window.setTimeout(() => {
					setLandedId(null);
				}, 620);
				return () => {
					window.clearTimeout(timer);
				};
			}, [landedId]);
			/* The band below the board is outside every board handler, so its listeners
			   live on the document. They read the current render's closures through a
			   ref, because the listeners themselves are registered once. */
			const belowBoardRef = (0, react.useRef)(null);
			belowBoardRef.current = (event, phase) => {
				const landing = belowBoardLanding(event);
				if (landing === null) return false;
				if (phase === "over") {
					event.preventDefault();
					if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "move";
					setOver((current) => sameLanding(current, landing) ? current : landing);
					return true;
				}
				event.preventDefault();
				const source = externalSource(event);
				if (!validSessionId(source)) {
					clearDrag();
					return true;
				}
				const from = dragGroup.current;
				Promise.resolve(applyLanding(landing, source, from)).then((committed) => {
					if (committed) {
						setLandedId(source);
						clearDrag();
					} else clearDrag();
				}).catch((reason) => {
					console.warn("pinned-sessions: drop below the board rejected:", reason);
					clearDrag();
				});
				return true;
			};
			(0, react.useEffect)(() => {
				const onOver = (event) => {
					const handle = belowBoardRef.current;
					if (handle !== null) handle(event, "over");
				};
				const onDrop = (event) => {
					const handle = belowBoardRef.current;
					if (handle !== null && handle(event, "drop")) event.stopPropagation();
				};
				document.addEventListener("dragover", onOver);
				document.addEventListener("drop", onDrop);
				return () => {
					document.removeEventListener("dragover", onOver);
					document.removeEventListener("drop", onDrop);
				};
			}, []);
			// A board with nothing pinned collapses: the section header below is the
			// Workspace list's own, so an empty board would be permanent chrome.
			// The group affordances stay reachable from that header instead.
			if (rows.length === 0) return null;
			/* A row only starts and ends a drag. Where the pointer is, and what the
			   drop commits, are owned by the board container's capture handlers —
			   otherwise a group block's bubbled dragover used to overwrite the row's
			   slot and a drop in a gap had no handler at all. */
			const dragPropsFor = (row, groupId = null) => ({
				draggable: !row.archived,
				onDragStart: (event) => {
					dragSource.current = row.id;
					dragGroup.current = groupId;
					setDragging(row.id);
					event.dataTransfer.effectAllowed = "move";
					try {
						event.dataTransfer.setData("text/plain", row.id);
					} catch {}
				},
				onDragEnd: clearDrag
			});
			const dropLine = (key) => (0, react_jsx_runtime.jsx)("div", { className: "psb-drop-line", "aria-hidden": "true" }, key);
			/**
			* One row plus any drop indicator that belongs around it.
			*
			* The indicator is a separate zero-height element rather than a border on
			* the row: a border would move the row by 2px mid-drag, and the whole list
			* would twitch as the pointer crosses rows.
			* @param row - the projected row.
			* @param groupId - the group the row currently renders inside.
			* @returns the row, possibly bracketed by a drop line.
			*/
			const rowElement = (row, groupId = null) => {
				const showsBefore = over?.kind === "row" && over.rowId === row.id && over.place === "before";
				const showsAfter = over?.kind === "row" && over.rowId === row.id && over.place === "after";
				const landed = landedId === row.id;
				const body = (0, react_jsx_runtime.jsxs)("div", {
				className: clsx("psb-row", row.waiting && "psb-row-waiting", row.done && "psb-row-done", dragging === row.id && "psb-row-dragging", landed && "psb-row-landed", showsBefore && "psb-slot-before", showsAfter && "psb-slot-after"),
				"data-current": row.id === currentId ? "true" : void 0,
				"data-archived": row.archived ? "true" : void 0,
				"data-waiting": row.waiting ? row.waitingKind ?? "true" : void 0,
				"aria-label": row.waiting ? `${row.title} — ${t("pinned.waiting." + (row.waitingKind ?? "question"))}` : void 0,
				/* The group block's drop handler reads this to decide the landing slot. */
				"data-session-id": row.id,
				role: "button",
				tabIndex: 0,
				title: row.title,
				onClick: () => {
					if (!row.archived) open(row.id);
				},
				onKeyDown: (event) => {
					if (event.key === "Enter" || event.key === " ") {
						event.preventDefault();
						if (!row.archived) open(row.id);
					}
				},
				onContextMenu: (event) => {
					event.preventDefault();
					openSessionMenu(row.id, row.title, {
						x: event.clientX,
						y: event.clientY
					});
				},
				...dragPropsFor(row, groupId),
				children: [(0, react_jsx_runtime.jsx)("span", {
					className: "psb-dot",
					"data-state": row.waiting ? "waiting" : row.running ? "running" : row.done ? "done" : "idle",
					"aria-hidden": "true",
					children: (0, react_jsx_runtime.jsx)("i", {})
				}, "dot"), (0, react_jsx_runtime.jsx)("span", {
					className: "psb-row-title",
					children: row.title
				}, "title"), (0, react_jsx_runtime.jsx)("button", {
					type: "button",
					/* A board row is pinned by definition, so this control always unpins.
					   stopPropagation keeps the row's own open() from firing. */
					className: "psb-row-pin",
					title: t("pinned.unpin"),
					"aria-label": `${t("pinned.unpin")}: ${row.title}`,
					onClick: (event) => {
						event.stopPropagation();
						Promise.resolve(unpin(row.id)).catch(() => {});
					},
					children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconPinFillRegular, { size: 14 })
				}, "unpin")]
				}, row.id);
				/* Pinned rows carry no Workspace heading, so the project a Session
				   belongs to is otherwise invisible here. Reuse the shipped hover card
				   and its content so the board answers the same question the Workspace
				   list does, with the same fields. */
				const carded = (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.HoverCard, {
					anchor: body,
					content: (0, react_jsx_runtime.jsx)(SessionHoverContent, {
						node: row,
						cwd: row.cwd === void 0 ? void 0 : abbreviateHomePath(row.cwd, home),
						now: Date.now(),
						renderSlot,
						t
					})
				}, row.id);
				/* Slot marker is drawn by the row's own pseudo-elements. Keeping the
				   returned element identical whether or not a slot is shown means React
				   never remounts the HoverCard or changes the row's flex slot mid-drag. */
				return carded;
			};
			return (0, react_jsx_runtime.jsxs)("div", {
				ref: boardRef,
				className: "psb-pinned",
				/* Capture phase on the whole board: this runs before any child, so a
				   group block can no longer overwrite the row's slot, and every pixel
				   of the board (header, list padding, gaps between groups) is a valid
				   drop target. The same resolver drives both the marker and the move. */
				onDragOverCapture: (event) => {
					if (!acceptsDrag(event)) return;
					event.preventDefault();
					event.dataTransfer.dropEffect = "move";
					const landing = resolveLanding(event);
					setOver((current) => sameLanding(current, landing) ? current : landing);
				},
				onDragLeave: (event) => {
					/* HTML5 drag events usually report relatedTarget === null even when
					   the pointer only moved between children. Use coordinates instead:
					   only clear when the pointer really left the board's box. */
					const rect = event.currentTarget.getBoundingClientRect();
					const { clientX: x, clientY: y } = event;
					if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return;
					setOver(null);
				},
				onDropCapture: (event) => {
					event.preventDefault();
					const landing = resolveLanding(event);
					const source = externalSource(event);
					const from = dragGroup.current;
					const finish = () => {
						setLandedId(source);
						clearDrag();
					};
					if (!validSessionId(source)) {
						clearDrag();
						return;
					}
					/* `applyLanding` awaits the Host pin for an outside Session, so the
					   layout is only written once the board can actually draw the row. */
					Promise.resolve(applyLanding(landing, source, from)).then((committed) => {
						if (committed) finish();
						else clearDrag();
					}).catch((reason) => {
						console.warn("pinned-sessions: drop rejected:", reason);
						clearDrag();
					});
				},
				children: [(0, react_jsx_runtime.jsxs)("div", {
					className: "psb-pinned-head",
					children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconPinFillRegular, { size: 12 }, "glyph"), (0, react_jsx_runtime.jsx)("span", { children: t("pinned.title") }, "label"), (0, react_jsx_runtime.jsx)("span", {
						className: "psb-pinned-count",
						children: rows.length
					}, "count"), (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: "psb-pinned-add",
						title: t("pinned.addGroup"),
						"aria-label": t("pinned.addGroup"),
						onClick: () => {
							setAdding(true);
							setDraft("");
						},
						children: "+"
					}, "add")]
				}, "head"), adding && (0, react_jsx_runtime.jsxs)("div", {
					className: "psb-pinned-newgroup",
					children: [(0, react_jsx_runtime.jsx)("input", {
						autoFocus: true,
						value: draft,
						placeholder: t("pinned.groupName"),
						onChange: (event) => {
							setDraft(event.target.value);
						},
						onKeyDown: (event) => {
							if (event.key === "Escape") {
								setAdding(false);
								return;
							}
							if (event.key !== "Enter") return;
							const name = draft.trim();
							setAdding(false);
							if (name !== "") actions.addPinboardGroup(name);
						}
					}), (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: "psb-pinned-add",
						title: t("pinned.confirm"),
						"aria-label": t("pinned.confirm"),
						onClick: () => {
							const name = draft.trim();
							setAdding(false);
							if (name !== "") actions.addPinboardGroup(name);
						},
						children: "✓"
					})]
				}, "newgroup"), (0, react_jsx_runtime.jsx)("div", {
					className: "psb-pinned-list",
					children: [(0, react_jsx_runtime.jsxs)("div", {
						className: "psb-pinned-body",
						children: [...grouped.buckets.map((bucket) => {
							const collapsed = bucket.group.collapsed === true;
							const intoGroup = over?.kind === "group" && over.groupId === bucket.group.id;
							return (0, react_jsx_runtime.jsxs)("div", {
								className: clsx("psb-group-block", intoGroup && "psb-drop-into"),
								"data-group-id": bucket.group.id,
								children: [(0, react_jsx_runtime.jsxs)("div", {
									className: clsx("psb-group-label", intoGroup && "psb-drop-into"),
									title: bucket.group.name,
									onPointerDown: (event) => {
										groupLabelDown.current = { x: event.clientX, y: event.clientY };
									},
									onClick: (event) => {
										/* A press-drag that merely crosses the label must not collapse
										   the group (and persist that collapse to the Host). */
										const start = groupLabelDown.current;
										if (start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
										actions.togglePinboardGroup(bucket.group.id, !collapsed);
									},
									children: [(0, react_jsx_runtime.jsx)("span", {
										className: "psb-chevron",
										"data-collapsed": collapsed ? "true" : void 0,
										"aria-hidden": "true",
										children: (0, react_jsx_runtime.jsx)("svg", {
											viewBox: "0 0 16 16",
											width: 10,
											height: 10,
											fill: "none",
											stroke: "currentColor",
											strokeWidth: 1.8,
											strokeLinecap: "round",
											children: (0, react_jsx_runtime.jsx)("path", { d: "M4.4 6.4 8 10l3.6-3.6" })
										})
									}), (0, react_jsx_runtime.jsx)("span", {
										className: "psb-group-name",
										children: bucket.group.name
									}), (0, react_jsx_runtime.jsx)("span", {
										className: "psb-group-count",
										children: bucket.rows.length
									}), (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "psb-group-del",
										title: t("pinned.removeGroup"),
										"aria-label": t("pinned.removeGroup"),
										onClick: (event) => {
											event.stopPropagation();
											actions.removePinboardGroup(bucket.group.id);
										},
										children: "×"
									})]
								}, "label"), collapsed ? null : (bucket.rows.length === 0 ? (0, react_jsx_runtime.jsx)("div", {
									className: "psb-group-hint",
									children: t("pinned.emptyGroup")
								}, "hint") : bucket.rows.map((row) => (0, react_jsx_runtime.jsxs)("div", {
									className: "psb-grouped-row",
									children: [rowElement(row, bucket.group.id)]
								}, `g:${row.id}`))), intoGroup ? dropLine("into") : null]
							}, bucket.group.id);
						}), (grouped.loose.length > 0 || grouped.buckets.length > 0) && (0, react_jsx_runtime.jsxs)("div", {
							className: clsx("psb-group-block psb-loose", over?.kind === "loose" && "psb-drop-into"),
							"data-group-id": "__loose__",
							children: [(0, react_jsx_runtime.jsxs)("div", {
								className: "psb-group-label psb-loose-label",
								title: t("pinned.ungrouped"),
								role: "button",
								tabIndex: 0,
								"aria-expanded": !looseCollapsed,
								onClick: () => {
									actions.toggleLooseCollapsed(!looseCollapsed);
								},
								onKeyDown: (event) => {
									if (event.key !== "Enter" && event.key !== " ") return;
									event.preventDefault();
									actions.toggleLooseCollapsed(!looseCollapsed);
								},
								children: [(0, react_jsx_runtime.jsx)("span", {
									className: "psb-chevron",
									"data-collapsed": looseCollapsed ? "true" : void 0,
									"aria-hidden": "true",
									children: (0, react_jsx_runtime.jsx)("svg", {
										viewBox: "0 0 16 16",
										width: 10,
										height: 10,
										fill: "none",
										stroke: "currentColor",
										strokeWidth: 1.8,
										strokeLinecap: "round",
										children: (0, react_jsx_runtime.jsx)("path", { d: "M4.4 6.4 8 10l3.6-3.6" })
									})
								}, "mark"), (0, react_jsx_runtime.jsx)("span", {
									className: "psb-group-name",
									children: t("pinned.ungrouped")
								}, "name"), (0, react_jsx_runtime.jsx)("span", {
									className: "psb-group-count",
									children: grouped.loose.length
								}, "count")]
							}, "loose-label"), looseCollapsed ? null : grouped.loose.map((row) => rowElement(row)),
							!looseCollapsed && grouped.loose.length === 0 ? (0, react_jsx_runtime.jsx)("div", {
								className: "psb-group-hint",
								children: t("pinned.emptyGroup")
							}, "loose-hint") : null,
							over?.kind === "loose" ? dropLine("into") : null]
						}, "__loose__key")]
					}, "body")]
				}, "list")]
			});
		}
		//#endregion

		//#region lib/types/client/rows/WorkspaceBrowser.js
		/**
		* The workspace/session browsing region filling the sidebar shell's
		* `sidebar.workspaces` hole: section header (title + view options + add
		* workspace), search, the grouped tree or flat list, and the workspace
		* dialogs. Wide state renders the full browser; rail state renders the two
		* region icons (search / add workspace) as 36px controls on the shell's shared
		* rail entry path, each requesting expansion through the owner share. Adding
		* is the header button's one action, so it raises the directory flow with no
		* menu in between; the flow and its error dialog live in WorkspacePicker
		* (same package — direct composition, no slot between them). A Session row's
		* "..." menu and hover buttons are the `sidebar.workspaces.session.menu.item`
		* and `sidebar.workspaces.session.row.action` lists rendered through this
		* entry's `renderSlot`; the actions in them, this package's own included,
		* are slot entries with their own behavior, so this component threads no
		* action callbacks and hosts no action surface.
		*/
		/**
		* Column slide length (--ds-transition-duration-slow): rail-search focus waits it out —
		* focus() forces a synchronous layout and would jank the slide.
		*/
		const EXPAND_SLIDE_MS = 300;
		/** Pause between the latest keystroke and a Host content-search request. */
		const SEARCH_DEBOUNCE_MS = 250;
		/** `session.search` wire bound, measured in JavaScript UTF-16 code units. */
		const SEARCH_QUERY_MAX_CODE_UNITS = 500;
		/** Non-blank Session rows visible per Workspace while no Session raises its watermark. */
		const SESSION_WATERMARK_BASE = 5;
		/** Highest watermark that attention-bearing Sessions raise automatically; Show more and search reveals may exceed it. */
		const SESSION_WATERMARK_AUTO_MAX = 50;
		/** Show the blank row plus the first `watermark` non-blank rows, in list order. */
		function watermarkRows(sessions, watermark) {
			let count = 0;
			const rows = sessions.filter((session) => {
				if (session.blank) return true;
				count += 1;
				return count <= watermark;
			});
			return {
				rows,
				hiddenCount: sessions.length - rows.length
			};
		}
		/**
		* Smallest watermark that covers every non-blank row within the automatic maximum that is running, has a running
		* child, awaits the user, carries an unread completion, or is current, and the reveal target at any position.
		*/
		function requiredWatermark(sessions, current, revealSessionId) {
			let index = 0;
			let required = 0;
			for (const session of sessions) {
				if (session.blank) continue;
				index += 1;
				if (index <= SESSION_WATERMARK_AUTO_MAX && (session.running || session.runningSubagentCount > 0 || session.pendingInteraction !== void 0 || session.completed || session.id === current) || session.id === revealSessionId) required = index;
			}
			return required;
		}
		/** Raise each listed group's watermark to its requirement; returns `marks` itself when nothing rises. */
		function raiseWatermarks(marks, required) {
			let raised = marks;
			for (const [key, watermark] of required) if (watermark > (raised[key] ?? SESSION_WATERMARK_BASE)) raised = {
				...raised,
				[key]: watermark
			};
			return raised;
		}
		/** Keep controlled input and RPC payload inside the session.search wire contract. */
		function sanitizeSearchQuery(value) {
			const withoutNul = value.replaceAll("\0", "");
			if (withoutNul.length <= SEARCH_QUERY_MAX_CODE_UNITS) return withoutNul;
			let end = SEARCH_QUERY_MAX_CODE_UNITS;
			const last = withoutNul.charCodeAt(end - 1);
			const next = withoutNul.charCodeAt(end);
			if (last >= 55296 && last <= 56319 && next >= 56320 && next <= 57343) end--;
			return withoutNul.slice(0, end);
		}
		/**
		* Accept the native drag at document level while a row drag is active: row
		* hover still owns the insertion marker, and releasing outside the list must
		* not be rendered as a rejected drop before dragend commits that last marker.
		*/
		function useNativeDragAcceptance(active) {
			(0, react.useEffect)(() => {
				if (!active) return;
				const acceptDrag = (event) => {
					event.preventDefault();
					if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "move";
				};
				const acceptDrop = (event) => {
					event.preventDefault();
				};
				document.addEventListener("dragover", acceptDrag);
				document.addEventListener("drop", acceptDrop);
				return () => {
					document.removeEventListener("dragover", acceptDrag);
					document.removeEventListener("drop", acceptDrop);
				};
			}, [active]);
		}
		/** Grouping, ordering, and archived-filter menu; own open state so it resets with the wide chrome. */
		function ViewOptionsMenu({ groupBy, orderBy, archivedFilter, onGroupPick, onOrderPick, onArchivedFilterPick, t }) {
			const [open, setOpen] = (0, react.useState)(false);
			return (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Menu, {
				open,
				onClose: () => {
					setOpen(false);
				},
				items: [
					{
						type: "label",
						id: "group-by",
						text: t("groupBy.label")
					},
					{
						id: "workspace",
						label: t("groupBy.workspace"),
						icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconFolderCloseRegular, {})
					},
					{
						id: "workspace-tree",
						label: t("groupBy.workspaceTree"),
						icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconWorkspaceTreeOutlineRegular, {})
					},
					{
						id: "flat",
						label: t("groupBy.flat"),
						icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconFlatListOutlineRegular, {})
					},
					{
						type: "separator",
						id: "order-by-separator"
					},
					{
						type: "label",
						id: "order-by",
						text: t("orderBy.label")
					},
					{
						id: "manual",
						label: t("orderBy.manual"),
						icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconChevronsUpDownOutlineRegular, {})
					},
					{
						id: "updated",
						label: t("orderBy.updated"),
						icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconClockOutlineRegular, {})
					},
					{
						type: "separator",
						id: "archived-filter-separator"
					},
					{
						type: "label",
						id: "filter-by",
						text: t("filterBy.label")
					},
					{
						id: "hide-archived",
						label: t("viewOptions.hideArchived"),
						icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconArchiveOffOutlineRegular, {})
					},
					{
						id: "show-archived",
						label: t("viewOptions.showArchived"),
						icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconQueueOutlineRegular, {})
					},
					{
						id: "only-archived",
						label: t("viewOptions.onlyArchived"),
						icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconArchiveCheckOutlineRegular, {})
					}
				],
				selectedIds: [
					groupBy,
					orderBy,
					{
						default: "hide-archived",
						show: "show-archived",
						only: "only-archived"
					}[archivedFilter]
				],
				onSelect: (id) => {
					if (id === "workspace" || id === "workspace-tree" || id === "flat") onGroupPick(id);
					else if (id === "manual" || id === "updated") onOrderPick(id);
					else if (id === "hide-archived") onArchivedFilterPick("default");
					else if (id === "show-archived") onArchivedFilterPick("show");
					else if (id === "only-archived") onArchivedFilterPick("only");
					setOpen(false);
				},
				align: "end",
				dense: true,
				listClassName: WorkspaceBrowser_module_css_default.viewOptionsMenu,
				portal: true,
				anchor: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
					label: t("viewOptions.label"),
					side: "bottom",
					delayMs: 500,
					portal: true,
					children: (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: clsx(WorkspaceBrowser_module_css_default.iconButton, WorkspaceBrowser_module_css_default.wide),
						"aria-label": t("viewOptions.label"),
						onClick: () => {
							setOpen((v) => !v);
						},
						children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconSlidersTwoOutlineRegular, {})
					})
				})
			});
		}
		/** Apply a visible drop to the complete account without removing hidden members. */
		function sessionDragOrder(order, rows, drag, over) {
			const source = rows.find((row) => row.id === drag.sessionId);
			const target = rows.find((row) => row.id === over.id);
			if (source === void 0 || target === void 0 || source.blank || source.pinned !== drag.pinned || target.pinned !== drag.pinned || source.id === target.id || !order.includes(source.id)) return;
			const section = rows.filter((row) => row.pinned === drag.pinned);
			const sourceIndex = section.findIndex((row) => row.id === source.id);
			if (section.filter((row) => row.id !== source.id).findIndex((row) => row.id === target.id) + (over.half === "after" ? 1 : 0) === sourceIndex) return;
			const next = order.filter((id) => id !== source.id);
			const targetIndex = next.indexOf(target.id);
			if (targetIndex === -1) return;
			next.splice(targetIndex + (over.half === "after" ? 1 : 0), 0, source.id);
			return pinCurrentBlank(next, rows.find((row) => row.blank)?.id);
		}
		/** Resolve an insertion side across the Workspace header, descendants, and Sessions. */
		function workspaceGroupHalf(e) {
			const rect = e.currentTarget.getBoundingClientRect();
			return e.clientY < rect.top + rect.height / 2 ? "before" : "after";
		}
		/** The list-empty placeholder — a glyph over the text; the archived-only view names its filter and offers the way back. */
		function EmptySessions({ rowState, onLeaveArchivedOnly, t }) {
			const archivedOnly = rowState.archivedFilter === "only";
			return (0, react_jsx_runtime.jsxs)("div", {
				className: WorkspaceBrowser_module_css_default.emptyState,
				"data-row-key": "empty",
				children: [
					archivedOnly ? (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconArchiveOutlineRegular, { size: 24 }) : (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconQueueOutlineRegular, { size: 24 }),
					(0, react_jsx_runtime.jsx)("div", { children: archivedOnly ? t("empty.noneArchived") : t("empty.none") }),
					archivedOnly && (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						className: WorkspaceBrowser_module_css_default.emptyAction,
						onClick: onLeaveArchivedOnly,
						children: t("empty.viewOthers")
					})
				]
			});
		}
		/** The scrolling session tree; unmounting drops the sessions subscription and the session watermarks. */
		function SessionTree({ list, useSessionStatus, startSession, open, openVolume, workspaces, ungroupedSessionIds, pinnedSessionIds = [], board = null, rowState, onLeaveArchivedOnly, workspaceReady, animationResetKey, usePanelInfo, useRemoteAccess, useSessionAccess, useWorkspaceAccess, onSessionRenameRequest, renderSlot, openSessionMenu, openWorkspaceMenu, useContextMenuTarget, useContextMenu, insertWorkspaceBefore, nestWorkspaces, groupExpansion, setGroupExpanded, setSessionOrder, home, t, revealSessionId, onSessionRevealed, shortcuts }) {
			const panelActive = usePanelInfo((info) => info.activePanelId !== null);
			const statuses = useSessionStatus((s) => s);
			const current = panelActive ? void 0 : Object.values(list.byId).find((session) => (session.retainedBy.mainView ?? 0) > 0)?.id;
			const revealGroup = revealSessionId === void 0 || !workspaceReady ? void 0 : owningGroupKey(workspaces, revealSessionId);
			const [storedWatermarks, setStoredWatermarks] = (0, react.useState)({});
			const [watermarkMotionKey, setWatermarkMotionKey] = (0, react.useState)(0);
			const [foldMotionKey, setFoldMotionKey] = (0, react.useState)(0);
			const [drag, setDrag] = (0, react.useState)(null);
			const sessionDropCommitted = (0, react.useRef)(false);
			const [workspaceDrag, setWorkspaceDrag] = (0, react.useState)(null);
			const workspaceDropCommitted = (0, react.useRef)(false);
			const nativeDragActive = drag !== null || workspaceDrag !== null;
			useNativeDragAcceptance(nativeDragActive);
			const currentGroup = current === void 0 || !workspaceReady ? void 0 : owningGroupKey(workspaces, current);
			(0, react.useEffect)(() => {
				if (current === void 0 || currentGroup === void 0 || Object.hasOwn(groupExpansion, currentGroup)) return;
				setGroupExpanded(currentGroup, true);
			}, [
				current,
				currentGroup,
				setGroupExpanded,
				groupExpansion
			]);
			const parents = (0, react.useMemo)(() => {
				if (!nestWorkspaces) return /* @__PURE__ */ new Map();
				const keysByPath = new Map(workspaces.map((workspace) => [workspace.path, workspace.workspaceId]));
				const paths = [...keysByPath.keys()];
				return new Map(workspaces.map((workspace) => {
					const path = owningParentFolder(workspace.path, paths);
					return [workspace.workspaceId, path === void 0 ? void 0 : keysByPath.get(path)];
				}));
			}, [nestWorkspaces, workspaces]);
			const currentAncestors = (0, react.useMemo)(() => {
				const keys = /* @__PURE__ */ new Set();
				for (let key = currentGroup === void 0 ? void 0 : parents.get(currentGroup); key !== void 0; key = parents.get(key)) keys.add(key);
				return keys;
			}, [currentGroup, parents]);
			const expandedGroups = (0, react.useMemo)(() => {
				const ancestorKeys = new Set(parents.values());
				return [...workspaces.map((workspace) => workspace.workspaceId), ""].filter((key) => groupExpansion[key] ?? ancestorKeys.has(key));
			}, [
				groupExpansion,
				parents,
				workspaces
			]);
			const groups = (0, react.useMemo)(() => deriveGroups(list, workspaces, rowState, statuses, {
				expandedGroups,
				ungroupedOrder: ungroupedSessionIds
			}), [
				list,
				workspaces,
				rowState,
				statuses,
				expandedGroups,
				ungroupedSessionIds
			]);
			(0, react.useEffect)(() => {
				for (let key = revealGroup; key !== void 0; key = parents.get(key)) if (groupExpansion[key] === false || key === revealGroup && groupExpansion[key] !== true) setGroupExpanded(key, true);
			}, [
				groupExpansion,
				parents,
				revealGroup,
				setGroupExpanded
			]);
			const baselines = new Map(groups.map((group) => [group.key, Math.max(SESSION_WATERMARK_BASE, requiredWatermark(group.sessions, current, group.key === revealGroup ? revealSessionId : void 0))]));
			const foldedKeys = new Set(groups.filter((group) => !group.expanded).map((group) => group.key));
			const underFoldedAncestor = (key) => {
				for (let owner = parents.get(key); owner !== void 0; owner = parents.get(owner)) if (foldedKeys.has(owner)) return true;
				return false;
			};
			const requiredWatermarks = new Map([...baselines].filter(([key]) => !underFoldedAncestor(key)));
			const sessionWatermarks = raiseWatermarks(storedWatermarks, requiredWatermarks);
			if (sessionWatermarks !== storedWatermarks) setStoredWatermarks((marks) => raiseWatermarks(marks, requiredWatermarks));
			const dropWatermarks = (drop) => {
				if (!Object.keys(storedWatermarks).some(drop)) return;
				setStoredWatermarks((marks) => Object.fromEntries(Object.entries(marks).filter(([key]) => !drop(key))));
				setWatermarkMotionKey((key) => key + 1);
			};
			const withinGroup = (key, root) => {
				for (let owner = key; owner !== void 0; owner = parents.get(owner)) if (owner === root) return true;
				return false;
			};
			const now = Date.now();
			const commitSessionDrag = (activeDrag, over) => {
				if (sessionDropCommitted.current) return;
				sessionDropCommitted.current = true;
				setDrag(null);
				const group = groups.find((candidate) => candidate.key === activeDrag.accountKey);
				if (group === void 0) return;
				if (over.id === activeDrag.sessionId) return;
				const accountSessionIds = activeDrag.accountKey === "" ? ungroupedSessionIds : workspaces.find((workspace) => workspace.workspaceId === activeDrag.accountKey)?.sessionIds;
				if (accountSessionIds === void 0) return;
				const renderedSessions = watermarkRows(group.sessions, sessionWatermarks[group.key] ?? SESSION_WATERMARK_BASE).rows;
				const nextOrder = sessionDragOrder(accountSessionIds, renderedSessions, activeDrag, over);
				if (nextOrder !== void 0) setSessionOrder(activeDrag.accountKey, nextOrder);
			};
			const commitWorkspaceDrag = (activeDrag, over) => {
				if (workspaceDropCommitted.current) return;
				workspaceDropCommitted.current = true;
				setWorkspaceDrag(null);
				const owner = parents.get(activeDrag.workspaceId);
				const siblings = workspaces.filter((workspace) => parents.get(workspace.workspaceId) === owner);
				const rowIndex = siblings.findIndex((workspace) => workspace.workspaceId === over.id);
				if (rowIndex === -1) return;
				const anchor = over.half === "before" ? over.id : siblings[rowIndex + 1]?.workspaceId;
				if (anchor === activeDrag.workspaceId) return;
				const sourceIndex = siblings.findIndex((workspace) => workspace.workspaceId === activeDrag.workspaceId);
				const anchorIndex = anchor === void 0 ? siblings.length : siblings.findIndex((workspace) => workspace.workspaceId === anchor);
				if (sourceIndex !== -1 && (anchorIndex === sourceIndex || anchorIndex === sourceIndex + 1)) return;
				insertWorkspaceBefore(activeDrag.workspaceId, anchor).catch((reason) => {
					console.warn("workspace reorder rejected:", reason);
				});
			};
			const childrenByParent = (0, react.useMemo)(() => {
				const rendered = new Set(groups.map((group) => group.key));
				const children = /* @__PURE__ */ new Map();
				for (const group of groups) {
					let parent = parents.get(group.key);
					while (parent !== void 0 && !rendered.has(parent)) parent = parents.get(parent);
					const siblings = children.get(parent);
					if (siblings === void 0) children.set(parent, [group]);
					else siblings.push(group);
				}
				return children;
			}, [groups, parents]);
			const rootGroups = childrenByParent.get(void 0) ?? [];
			const workspaceDropAtListStart = rootGroups[0]?.workspaceId !== void 0 && workspaceDrag?.over?.id === rootGroups[0].workspaceId && workspaceDrag.over.half === "before";
			const rowKeys = groups.length === 0 ? ["empty"] : [];
			const renderGroup = (group, depth) => {
				const workspaceId = group.workspaceId;
				const children = childrenByParent.get(group.key) ?? [];
				const compatibleDrag = workspaceDrag !== null && parents.get(workspaceDrag.workspaceId) === parents.get(group.key);
				const watermark = sessionWatermarks[group.key] ?? SESSION_WATERMARK_BASE;
				/* A pinned Session stays in its Workspace too: the board is a shortcut,
				   not a move, and hiding it here made a pinned Session look absent from
				   the Workspace it belongs to. */
				const listed = group.sessions;
				const collapsed = watermarkRows(listed, baselines.get(group.key) ?? SESSION_WATERMARK_BASE);
				const visible = watermarkRows(listed, watermark);
				const sessionsExpanded = visible.hiddenCount === 0;
				rowKeys.push(`workspace:${group.key}`);
				const childRows = group.expanded ? children.map((child) => renderGroup(child, depth + 1)) : [];
				const sessions = visible.rows;
				for (const node of sessions) rowKeys.push(`session:${node.id}`);
				if (collapsed.hiddenCount > 0) rowKeys.push(`overflow:${group.key}`);
				const workspaceMarker = workspaceId !== void 0 && workspaceDrag?.over?.id === workspaceId ? workspaceDrag.over.half : null;
				const workspaceDragProps = workspaceId === void 0 ? void 0 : {
					start: () => {
						workspaceDropCommitted.current = false;
						setWorkspaceDrag({
							workspaceId,
							over: null
						});
					},
					end: () => {
						if (workspaceDrag?.over !== null && workspaceDrag?.over !== void 0) commitWorkspaceDrag(workspaceDrag, workspaceDrag.over);
						else setWorkspaceDrag(null);
						workspaceDropCommitted.current = false;
					}
				};
				const hoverWorkspace = workspaceId === void 0 || !compatibleDrag ? void 0 : (half) => {
					setWorkspaceDrag((active) => active === null ? active : {
						...active,
						over: {
							id: workspaceId,
							half
						}
					});
				};
				const dropWorkspace = workspaceId === void 0 || !compatibleDrag ? void 0 : (half) => {
					commitWorkspaceDrag(workspaceDrag, {
						id: workspaceId,
						half
					});
				};
				return (0, react_jsx_runtime.jsxs)("div", {
					style: { "--dsh-workspace-indent": `${depth * 12}px` },
					className: clsx(WorkspaceBrowser_module_css_default.groupSection, workspaceMarker === "before" && WorkspaceBrowser_module_css_default.workspaceDropBefore, workspaceMarker === "after" && WorkspaceBrowser_module_css_default.workspaceDropAfter),
					onDragOver: workspaceDrag === null ? void 0 : (e) => {
						e.preventDefault();
						if (hoverWorkspace === void 0 && parents.get(group.key) !== void 0) return;
						e.stopPropagation();
						if (hoverWorkspace === void 0) {
							e.dataTransfer.dropEffect = "none";
							if (workspaceDrag.over !== null) setWorkspaceDrag({
								...workspaceDrag,
								over: null
							});
						} else {
							e.dataTransfer.dropEffect = "move";
							hoverWorkspace(workspaceGroupHalf(e));
						}
					},
					onDrop: workspaceDrag === null ? void 0 : (e) => {
						e.preventDefault();
						if (dropWorkspace === void 0 && parents.get(group.key) !== void 0) return;
						e.stopPropagation();
						if (dropWorkspace === void 0) {
							workspaceDropCommitted.current = true;
							setWorkspaceDrag(null);
						} else dropWorkspace(workspaceGroupHalf(e));
					},
					children: [
						(0, react_jsx_runtime.jsx)(ProjectRowItem, {
							newShortcut: shortcuts.find((row) => row.id === "session.new"),
							group,
							openWorkspaceMenu,
							useContextMenu,
							useContextMenuTarget,
							useRemoteAccess,
							useWorkspaceAccess,
							containsCurrentDescendant: currentAncestors.has(group.key),
							home,
							t,
							onToggle: () => {
								if (group.expanded) dropWatermarks((key) => withinGroup(key, group.key));
								setFoldMotionKey((key) => key + 1);
								setGroupExpanded(group.key, !group.expanded);
							},
							onCreate: () => {
								if (group.workspaceId !== void 0) {
									setGroupExpanded(group.key, true);
									startSession(group.workspaceId);
								}
							},
							drag: workspaceDragProps
						}),
						childRows.length > 0 && (0, react_jsx_runtime.jsx)("div", {
							role: "group",
							children: childRows
						}),
						sessions.map((node) => {
							const sameGroupDrag = drag !== null && drag.accountKey === group.key;
							const compatibleTarget = sameGroupDrag && drag.pinned === node.pinned;
							const normalizeHalf = (half) => node.blank ? "after" : half;
							const dragProps = {
								start: () => {
									sessionDropCommitted.current = false;
									setDrag({
										accountKey: group.key,
										sessionId: node.id,
										pinned: node.pinned,
										over: null
									});
								},
								active: compatibleTarget,
								marker: sameGroupDrag && drag.over?.id === node.id ? drag.over.half : null,
								hover: (half) => {
									/* v8 ignore next -- narrowing guard: Rows gates hover on `active`, which is false while the drag state is null. */
									setDrag((d) => d === null ? d : {
										...d,
										over: {
											id: node.id,
											half: normalizeHalf(half)
										}
									});
								},
								drop: (half) => {
									/* v8 ignore next -- narrowing guard: Rows gates drop on `active`, which is false while the drag state is null. */
									if (drag === null) return;
									commitSessionDrag(drag, {
										id: node.id,
										half: normalizeHalf(half)
									});
								},
								end: () => {
									if (drag?.over !== null && drag?.over !== void 0) commitSessionDrag(drag, drag.over);
									else setDrag(null);
									sessionDropCommitted.current = false;
								}
							};
							return (0, react_jsx_runtime.jsx)(SessionNodeItem, {
								node,
								currentId: current,
								now,
								onOpen: open,
								onRenameRequest: onSessionRenameRequest,
								openVolume: openVolume,
								renderSlot,
								openSessionMenu,
								useContextMenu,
								useContextMenuTarget,
								onReveal: node.id === revealSessionId && group.key === revealGroup ? () => {
									onSessionRevealed(node.id);
								} : void 0,
								drag: dragProps,
								home,
								useSessionAccess,
								t
							}, node.id);
						}),
						collapsed.hiddenCount > 0 && (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: WorkspaceBrowser_module_css_default.sessionOverflowButton,
							"data-row-key": `overflow:${group.key}`,
							"aria-expanded": sessionsExpanded,
							onClick: () => {
								if (sessionsExpanded) {
									dropWatermarks((key) => key === group.key);
									return;
								}
								setStoredWatermarks((marks) => ({
									...marks,
									[group.key]: visible.hiddenCount <= SESSION_WATERMARK_BASE ? Infinity : watermark + SESSION_WATERMARK_BASE
								}));
								setWatermarkMotionKey((key) => key + 1);
							},
							children: sessionsExpanded ? t("sessions.collapse") : t("sessions.expand", { n: visible.hiddenCount })
						})
					]
				}, group.key);
			};
			/* A Workspace group answers "what is in this project"; it does not answer
			   "what was I just doing". These rows are the most recently active
			   conversations across every Workspace, in one place, newest first. */
			const RECENT_LIMIT = 10;
			const RECENT_STEP = 10;
			const recentRows = (0, react.useMemo)(() => {
				const archivedSet = new Set(rowState.archivedSessionIds);
				const seen = new Set();
				const out = [];
				for (const id of list.ids) {
					const summary = list.byId[id];
					if (summary === void 0 || seen.has(id)) continue;
					seen.add(id);
					if (summary.blank) continue;
					if (!sessionVisible(summary, current, archivedSet, rowState.archivedFilter)) continue;
					out.push(summary);
				}
				/* Build nodes first: `running` comes from the unified status map, which
				   the raw summary does not reliably carry. Live sessions then lead the
				   section; within each group the durable message time still decides. */
				const pinnedSet = new Set(rowState.pinnedSessionIds);
				const nodes = out.map((summary) => sessionNode(summary, list, statuses, pinnedSet, archivedSet));
				nodes.sort(byRunningThenActivity);
				return nodes;
			}, [list, rowState, current, statuses]);
			const [recentShown, setRecentShown] = react.useState(RECENT_LIMIT);
			const [recentFolded, setRecentFolded] = react.useState(readRecentFolded);
			const toggleRecentFolded = () => {
				setFoldMotionKey((key) => key + 1);
				setRecentFolded((folded) => {
					const next = !folded;
					writeRecentFolded(next);
					return next;
				});
			};
			const showMoreRecent = () => {
				setFoldMotionKey((key) => key + 1);
				setRecentShown((shown) => shown + RECENT_STEP);
			};
			const recentVisible = recentFolded ? [] : recentRows.slice(0, recentShown);
			const recentHidden = recentRows.length - recentVisible.length;
			for (const node of recentVisible) rowKeys.push(`recent:${node.id}`);
			const recentSection = recentRows.length === 0 ? null : (0, react_jsx_runtime.jsxs)("div", {
				className: clsx(WorkspaceBrowser_module_css_default.groupSection, "psb-recent"),
				children: [
					(0, react_jsx_runtime.jsxs)("div", {
						className: clsx(WorkspaceBrowser_module_css_default.sectionHeader, "psb-recent-head"),
						role: "button",
						tabIndex: 0,
						"aria-expanded": !recentFolded,
						"aria-label": t(recentFolded ? "recent.expand" : "recent.collapseSection"),
						title: t(recentFolded ? "recent.expand" : "recent.collapseSection"),
						onClick: toggleRecentFolded,
						onKeyDown: (event) => {
							if (event.key === "Enter" || event.key === " ") {
								event.preventDefault();
								toggleRecentFolded();
							}
						},
						children: [(0, react_jsx_runtime.jsx)("span", {
							className: "psb-chevron",
							"data-collapsed": recentFolded ? "true" : void 0,
							"aria-hidden": "true",
							children: (0, react_jsx_runtime.jsx)("svg", {
								viewBox: "0 0 16 16", width: 10, height: 10, fill: "none",
								stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round",
								children: (0, react_jsx_runtime.jsx)("path", { d: "M4.4 6.4 8 10l3.6-3.6" })
							})
						}, "chevron"), (0, react_jsx_runtime.jsx)("span", {
							className: WorkspaceBrowser_module_css_default.sectionLabel,
							children: t("recent.title")
						}, "label"), (0, react_jsx_runtime.jsx)("span", {
							className: "psb-recent-count",
							/* The badge counts the rows on screen, not every Session that
							   exists: a 91 next to six rows reads as a broken list. */
							children: recentFolded ? `${recentRows.length}` : `${recentVisible.length}/${recentRows.length}`
						}, "count")]
					}, "head"),
					!recentFolded && recentVisible.map((node) => (0, react_jsx_runtime.jsx)(SessionNodeItem, {
						node,
						/* SessionTree names the selected Session `current`; the row wants `currentId`. */
						currentId: current,
						now,
						onOpen: open,
						onRenameRequest: onSessionRenameRequest,
						openVolume,
						renderSlot,
						openSessionMenu,
						useContextMenu,
						useContextMenuTarget,
						useSessionAccess,
						home,
						t
					}, `recent:${node.id}`)),
					/* Both directions are reachable at once while anything is hidden: with
					   a long history, only offering Collapse after every row had been paged
					   in would put the way back hundreds of rows away. */
					!recentFolded && (recentHidden > 0 || recentShown > RECENT_LIMIT) && (0, react_jsx_runtime.jsxs)("div", {
						className: "psb-recent-actions",
						children: [recentHidden > 0 && (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "psb-recent-more",
							"aria-expanded": false,
							onClick: showMoreRecent,
							children: t("recent.showMore", { n: Math.min(recentHidden, RECENT_STEP) })
						}), recentShown > RECENT_LIMIT && (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "psb-recent-more",
							"aria-expanded": true,
							onClick: () => {
								setFoldMotionKey((key) => key + 1);
								setRecentShown(RECENT_LIMIT);
							},
							children: t("recent.collapse")
						})]
					})
				]
			}, "recent-section");
			const groupRows = rootGroups.map((group) => renderGroup(group, 0));
			return (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.HoverCardGroup, {
				className: clsx(WorkspaceBrowser_module_css_default.treeBody, WorkspaceBrowser_module_css_default.wide),
				children: [
					workspaceDropAtListStart && (0, react_jsx_runtime.jsx)("span", {
						className: WorkspaceBrowser_module_css_default.listTopDropIndicator,
						"aria-hidden": "true"
					}),
					(0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.AnimatedRows, {
						className: clsx(WorkspaceBrowser_module_css_default.list, workspaceDropAtListStart && WorkspaceBrowser_module_css_default.listTopDropActive),
						role: "tree",
						label: t("section.sessions"),
						rowKeys,
						ready: list.phase === "ready" && workspaceReady && !nativeDragActive,
						resetKey: JSON.stringify([animationResetKey, watermarkMotionKey, foldMotionKey]),
						children: [board, groups.length === 0 && (0, react_jsx_runtime.jsx)(EmptySessions, {
							rowState,
							onLeaveArchivedOnly,
							t
						}), recentSection, groupRows]
					}),
					(0, react_jsx_runtime.jsx)("span", { className: WorkspaceBrowser_module_css_default.fade })
				]
			});
		}
		/** The flat "In one list" body: every session is one draggable top-level row. */
		function FlatList({ list, sessionIds, rowState, onLeaveArchivedOnly, useSessionStatus, useSessionAccess, open, openVolume, onSessionRenameRequest, usePanelInfo, setSessionOrder, workspaceReady, animationResetKey, revealSessionId, onSessionRevealed, renderSlot, openSessionMenu, useContextMenuTarget, useContextMenu, home, t }) {
			const panelActive = usePanelInfo((info) => info.activePanelId !== null);
			const statuses = useSessionStatus((s) => s);
			const rows = (0, react.useMemo)(() => deriveFlat(list, sessionIds, rowState, statuses), [
				list,
				sessionIds,
				rowState,
				statuses
			]);
			const [drag, setDrag] = (0, react.useState)(null);
			const dropCommitted = (0, react.useRef)(false);
			useNativeDragAcceptance(drag !== null);
			const currentId = panelActive ? void 0 : Object.values(list.byId).find((session) => (session.retainedBy.mainView ?? 0) > 0)?.id;
			const commitDrag = (activeDrag, over) => {
				if (dropCommitted.current) return;
				dropCommitted.current = true;
				setDrag(null);
				const nextOrder = sessionDragOrder(sessionIds, rows, activeDrag, over);
				if (nextOrder !== void 0) setSessionOrder(FLAT_SESSION_ORDER_KEY, nextOrder);
			};
			const now = Date.now();
			return (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.HoverCardGroup, {
				className: clsx(WorkspaceBrowser_module_css_default.treeBody, WorkspaceBrowser_module_css_default.wide),
				children: [(0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.AnimatedRows, {
					className: clsx(WorkspaceBrowser_module_css_default.list, WorkspaceBrowser_module_css_default.flatList),
					role: "tree",
					label: t("section.sessions"),
					rowKeys: rows.length === 0 ? ["empty"] : rows.map((row) => `session:${row.id}`),
					ready: list.phase === "ready" && workspaceReady && drag === null,
					resetKey: animationResetKey,
					children: [rows.length === 0 && (0, react_jsx_runtime.jsx)(EmptySessions, {
						rowState,
						onLeaveArchivedOnly,
						t
					}), rows.map((node) => {
						const active = drag !== null && drag.pinned === node.pinned;
						const normalizeHalf = (half) => node.blank ? "after" : half;
						return (0, react_jsx_runtime.jsx)(SessionNodeItem, {
							node,
							currentId,
							now,
							onOpen: open,
							onRenameRequest: onSessionRenameRequest,
							openVolume: openVolume,
							renderSlot,
							openSessionMenu,
							useContextMenu,
							useContextMenuTarget,
							onReveal: node.id === revealSessionId ? () => {
								onSessionRevealed(node.id);
							} : void 0,
							useSessionAccess,
							drag: {
								start: () => {
									dropCommitted.current = false;
									setDrag({
										accountKey: FLAT_SESSION_ORDER_KEY,
										sessionId: node.id,
										pinned: node.pinned,
										over: null
									});
								},
								active,
								marker: active && drag.over?.id === node.id ? drag.over.half : null,
								hover: (half) => {
									setDrag((current) => current === null ? current : {
										...current,
										over: {
											id: node.id,
											half: normalizeHalf(half)
										}
									});
								},
								drop: (half) => {
									if (drag !== null) commitDrag(drag, {
										id: node.id,
										half: normalizeHalf(half)
									});
								},
								end: () => {
									if (drag?.over !== null && drag?.over !== void 0) commitDrag(drag, drag.over);
									else setDrag(null);
									dropCommitted.current = false;
								}
							},
							home,
							t
						}, node.id);
					})]
				}), (0, react_jsx_runtime.jsx)("span", { className: WorkspaceBrowser_module_css_default.fade })]
			});
		}
		/** Flat search body: local metadata matches plus the current Host result page. */
		function SearchResults({ useSessions, useSessionStatus, open, onUnarchive, workspaces, archivedSessionIds, archivedFilter, query, remote, resultLimit, usePanelInfo, useSessionAccess, t }) {
			const panelActive = usePanelInfo((info) => info.activePanelId !== null);
			const list = useSessions((s) => s);
			const statuses = useSessionStatus((s) => s);
			const currentRemote = remote.query === query ? remote : {
				query,
				status: "loading",
				items: [],
				hasMore: false
			};
			const results = (0, react.useMemo)(() => deriveSearchResults(list, workspaces, query, archivedSessionIds, archivedFilter, statuses, currentRemote, resultLimit), [
				list,
				workspaces,
				query,
				archivedSessionIds,
				archivedFilter,
				statuses,
				currentRemote,
				resultLimit
			]);
			const pending = currentRemote.status === "loading";
			const currentId = panelActive ? void 0 : Object.values(list.byId).find((session) => (session.retainedBy.mainView ?? 0) > 0)?.id;
			return (0, react_jsx_runtime.jsxs)("div", {
				className: clsx(WorkspaceBrowser_module_css_default.treeBody, WorkspaceBrowser_module_css_default.wide),
				children: [(0, react_jsx_runtime.jsxs)("div", {
					className: WorkspaceBrowser_module_css_default.list,
					children: [
						(0, react_jsx_runtime.jsx)("div", {
							className: WorkspaceBrowser_module_css_default.searchTree,
							role: "tree",
							"aria-label": t("search.results.aria"),
							children: results.items.map((result) => (0, react_jsx_runtime.jsx)(SearchResultItem, {
								result,
								currentId,
								onOpen: open,
								onUnarchive,
								useSessionAccess,
								t
							}, result.id))
						}),
						pending && (0, react_jsx_runtime.jsx)("div", {
							role: "status",
							"aria-label": t("search.pending"),
							children: (results.items.length === 0 ? [0, 1] : [0]).map((i) => (0, react_jsx_runtime.jsxs)("div", {
								className: WorkspaceBrowser_module_css_default.skeletonRow,
								"aria-hidden": "true",
								children: [(0, react_jsx_runtime.jsx)("span", { className: WorkspaceBrowser_module_css_default.skeletonDot }), (0, react_jsx_runtime.jsxs)("span", {
									className: WorkspaceBrowser_module_css_default.skeletonBars,
									children: [(0, react_jsx_runtime.jsx)("span", { className: WorkspaceBrowser_module_css_default.skeletonBar }), (0, react_jsx_runtime.jsx)("span", { className: clsx(WorkspaceBrowser_module_css_default.skeletonBar, WorkspaceBrowser_module_css_default.skeletonBarWide) })]
								})]
							}, i))
						}),
						!pending && results.items.length === 0 && (0, react_jsx_runtime.jsx)("div", {
							className: WorkspaceBrowser_module_css_default.empty,
							children: t("search.noMatches")
						}),
						results.hasMore && (0, react_jsx_runtime.jsx)("div", {
							className: WorkspaceBrowser_module_css_default.searchStatus,
							children: t("search.hasMore", { n: resultLimit })
						})
					]
				}), (0, react_jsx_runtime.jsx)("span", { className: WorkspaceBrowser_module_css_default.fade })]
			});
		}
		/**
		* Render the browsing region.
		* @param props - composed slot props (shell owner share + store + injected actions).
		* @returns the region element tree.
		*/
		function WorkspaceBrowser({ wide, usePanelInfo, expandSidebar, useSessions, useSessionStatus, useRemoteAccess, useSessionAccess, useWorkspaceAccess, useWorkspaces, useStore, actions, pin, unpin, startSession, open, requestSessionRename, notifyArchivedNotOpenable, renameWorkspace, useWorkspaceActionRequest, settleWorkspaceAction, deleteWorkspace, insertWorkspaceBefore, unarchiveSession, createWorkspace, searchSessions, searchResultLimit, useDirectoryFlow, useHostInfo, useShortcuts, useWorkspaceShortcuts, requestSearch, requestAddWorkspace, closeAddWorkspace, setDirectoryBusy, renderSlot, openSessionMenu, openWorkspaceMenu, useContextMenuTarget, useContextMenu, usePinboardLayoutReady, t }) {
			const home = useHostInfo((info) => info.home);
			const layoutReady = usePinboardLayoutReady((ready) => ready);
			const shortcuts = useShortcuts((rows) => rows);
			const searchShortcut = shortcuts.find((row) => row.id === "session.search");
			const addShortcut = shortcuts.find((row) => row.id === "workspace.add");
			const shortcutState = useWorkspaceShortcuts((state) => state);
			const list = useSessions((state) => state);
			const storedWorkspaces = useWorkspaces((state) => state.items);
			const defaultWorkspaceName = t("workspace.defaultName");
			const workspaces = (0, react.useMemo)(() => storedWorkspaces.map((workspace) => ({
				...workspace,
				title: workspaceDisplayTitle(workspace.title, defaultWorkspaceName)
			})), [storedWorkspaces, defaultWorkspaceName]);
			const workspacePhase = useWorkspaces((state) => state.phase);
			const workspaceStreamState = useWorkspaces((state) => state.state);
			const archivedSessionIds = useWorkspaces((state) => state.archivedSessionIds);
			const pinnedSessionIds = useWorkspaces((state) => state.pinnedSessionIds);
			const directoryFlowAvailable = useDirectoryFlow((occupied) => occupied);
			const groupBy = useStore((s) => s.groupBy);
			const orderBy = useStore((s) => s.orderBy);
			const archivedFilter = useStore((s) => s.archivedFilter ?? "default");
			const groupExpansion = useStore((s) => s.groupExpansion);
			const sessionOrderByAccount = useStore((s) => s.sessionOrderByAccount);
			const guardedOpen = (sessionId) => {
				if (archivedSessionIds.includes(sessionId)) {
					notifyArchivedNotOpenable();
					return;
				}
				open(sessionId);
			};
			/* A retired volume is archived, and an archived Session cannot be opened
			   while it stays archived. Restoring it first is the only route the
			   platform offers, and it leaves the volume as an ordinary readable
			   Session; archiving it again returns it to the list. */
			const openVolume = (sessionId) => {
				unarchiveSession(sessionId).then(() => open(sessionId)).catch((reason) => {
					console.warn("session unarchive rejected:", reason);
				});
			};
			const leaveArchivedOnly = () => {
				actions.setArchivedFilter("default");
			};
			const workspaceReady = workspacePhase === "ready" && workspaceStreamState !== "loading";
			const mainSessionId = Object.values(list.byId).find((session) => (session.retainedBy.mainView ?? 0) > 0)?.id;
			const currentBlank = mainSessionId !== void 0 && list.byId[mainSessionId]?.blank === true ? mainSessionId : void 0;
			const ungroupedMemberIds = (0, react.useMemo)(() => {
				const accounted = new Set(workspaces.flatMap((workspace) => workspace.sessionIds));
				return list.ids.filter((id) => list.byId[id] !== void 0 && !accounted.has(id));
			}, [list, workspaces]);
			const orderState = (0, react.useMemo)(() => ({
				pinnedSessionIds,
				archivedSessionIds
			}), [archivedSessionIds, pinnedSessionIds]);
			const rowState = (0, react.useMemo)(() => ({
				...orderState,
				archivedFilter
			}), [orderState, archivedFilter]);
			const flatMemberIds = (0, react.useMemo)(() => sessionMemberIds(list), [list]);
			const orderedWorkspaces = (0, react.useMemo)(() => workspaces.map((workspace) => {
				const memberIds = workspace.sessionIds;
				const baseOrder = orderBy === "updated" ? orderByRecency(memberIds, list.byId) : reconcileManualOrder(memberIds, sessionOrderByAccount[workspace.workspaceId], list.byId, orderState);
				return {
					...workspace,
					sessionIds: pinCurrentBlank(baseOrder, currentBlank !== void 0 && memberIds.includes(currentBlank) ? currentBlank : void 0)
				};
			}), [
				currentBlank,
				list.byId,
				orderBy,
				orderState,
				sessionOrderByAccount,
				workspaces
			]);
			const orderedUngroupedSessionIds = (0, react.useMemo)(() => {
				return pinCurrentBlank(orderBy === "updated" ? orderByRecency(ungroupedMemberIds, list.byId) : reconcileManualOrder(ungroupedMemberIds, sessionOrderByAccount[""], list.byId, orderState), currentBlank !== void 0 && ungroupedMemberIds.includes(currentBlank) ? currentBlank : void 0);
			}, [
				currentBlank,
				list.byId,
				orderBy,
				orderState,
				sessionOrderByAccount,
				ungroupedMemberIds
			]);
			const orderedFlatSessionIds = (0, react.useMemo)(() => {
				return pinCurrentBlank(orderBy === "updated" ? orderByRecency(flatMemberIds, list.byId) : reconcileManualOrder(flatMemberIds, sessionOrderByAccount[FLAT_SESSION_ORDER_KEY], list.byId, orderState), currentBlank !== void 0 && flatMemberIds.includes(currentBlank) ? currentBlank : void 0);
			}, [
				currentBlank,
				flatMemberIds,
				list.byId,
				orderBy,
				orderState,
				sessionOrderByAccount
			]);
			const activeSessionOrders = (0, react.useMemo)(() => Object.fromEntries([
				...orderedWorkspaces.map((workspace) => [workspace.workspaceId, workspace.sessionIds]),
				["", orderedUngroupedSessionIds],
				[FLAT_SESSION_ORDER_KEY, orderedFlatSessionIds]
			]), [
				orderedFlatSessionIds,
				orderedUngroupedSessionIds,
				orderedWorkspaces
			]);
			(0, react.useEffect)(() => {
				if (workspacePhase !== "ready") return;
				actions.retainAccountKeys([
					"",
					FLAT_SESSION_ORDER_KEY,
					...workspaces.map((workspace) => workspace.workspaceId)
				]);
			}, [
				actions.retainAccountKeys,
				workspacePhase,
				workspaces
			]);
			(0, react.useEffect)(() => {
				if (list.phase !== "ready" || workspaceReady || orderBy !== "manual" || currentBlank === void 0) return;
				const changed = {};
				for (const [key, ids] of Object.entries(activeSessionOrders)) {
					if (key !== "__flat_session_order__" && workspacePhase !== "ready") continue;
					const saved = sessionOrderByAccount[key] ?? [];
					if (ids[0] !== currentBlank || saved[0] === currentBlank) continue;
					changed[key] = [currentBlank, ...saved.filter((id) => id !== currentBlank)];
				}
				if (Object.keys(changed).length > 0) actions.syncSessionOrders(changed);
			}, [
				actions.syncSessionOrders,
				activeSessionOrders,
				currentBlank,
				list.phase,
				orderBy,
				sessionOrderByAccount,
				workspacePhase,
				workspaceReady
			]);
			(0, react.useEffect)(() => {
				if (list.phase !== "ready" || !workspaceReady || orderBy !== "manual" || currentBlank === void 0) return;
				if (Object.entries(activeSessionOrders).some(([key, ids]) => ids[0] === currentBlank && sessionOrderByAccount[key]?.[0] !== currentBlank)) actions.syncSessionOrders(activeSessionOrders);
			}, [
				actions.syncSessionOrders,
				activeSessionOrders,
				currentBlank,
				list.phase,
				orderBy,
				sessionOrderByAccount,
				workspaceReady
			]);
			const saveSessionOrder = (accountKey, order) => {
				actions.setSessionOrder(accountKey, order, activeSessionOrders);
			};
			const [query, setQuery] = (0, react.useState)("");
			const [searchExpanded, setSearchExpanded] = (0, react.useState)(false);
			const [searchSpacingMotionEnabled, setSearchSpacingMotionEnabled] = (0, react.useState)(false);
			const [searchOnExpand, setSearchOnExpand] = (0, react.useState)(false);
			const [lastSearchRequest, setLastSearchRequest] = (0, react.useState)(0);
			if (lastSearchRequest !== shortcutState.searchRequest) {
				setLastSearchRequest(shortcutState.searchRequest);
				if (shortcutState.searchRequest !== 0) {
					setSearchExpanded(true);
					setSearchSpacingMotionEnabled(wide);
					if (!wide) setSearchOnExpand(true);
				}
			}
			if (!wide && searchSpacingMotionEnabled) setSearchSpacingMotionEnabled(false);
			const changeSearchExpanded = (expanded) => {
				setSearchSpacingMotionEnabled(wide);
				setSearchExpanded(expanded);
			};
			const [revealSessionId, setRevealSessionId] = (0, react.useState)(void 0);
			const normalizedQuery = sanitizeSearchQuery(query).trim();
			const [remoteSearch, setRemoteSearch] = (0, react.useState)({
				query: "",
				status: "idle",
				items: [],
				hasMore: false
			});
			const searchRoot = (0, react.useRef)(null);
			const searchInput = (0, react.useRef)(null);
			const wsPickerOpen = shortcutState.addRequested;
			const wsPlusRef = (0, react.useRef)(null);
			const workspaceActionRequest = useWorkspaceActionRequest((value) => value);
			const openSearchResult = (sessionId) => {
				if (archivedSessionIds.includes(sessionId)) {
					notifyArchivedNotOpenable();
					return;
				}
				setRevealSessionId(sessionId);
				setQuery("");
				changeSearchExpanded(false);
				open(sessionId);
			};
			const acknowledgeSessionReveal = (sessionId) => {
				setRevealSessionId((current) => current === sessionId ? void 0 : current);
			};
			(0, react.useEffect)(() => {
				if (normalizedQuery !== "") setRevealSessionId(void 0);
			}, [normalizedQuery]);
			(0, react.useEffect)(() => {
				if (wide && searchOnExpand) {
					const timer = window.setTimeout(() => {
						searchInput.current?.focus({ preventScroll: true });
						setSearchOnExpand(false);
					}, EXPAND_SLIDE_MS);
					return () => {
						window.clearTimeout(timer);
					};
				}
			}, [wide, searchOnExpand]);
			(0, react.useEffect)(() => {
				if (shortcutState.searchRequest === 0) return;
				closeAddWorkspace();
				if (!wide || searchInput.current?.closest("[inert]")) {
					setSearchOnExpand(true);
					expandSidebar();
				} else searchInput.current?.focus({ preventScroll: true });
			}, [shortcutState.searchRequest]);
			(0, react.useEffect)(() => {
				if (!wide || !searchExpanded || searchOnExpand) return;
				searchInput.current?.focus({ preventScroll: true });
			}, [
				wide,
				searchExpanded,
				searchOnExpand
			]);
			(0, react.useEffect)(() => {
				if (!wide || !searchExpanded || searchOnExpand) return;
				const onClick = (event) => {
					if (!(event.target instanceof Node) || searchRoot.current?.contains(event.target) === true) return;
					searchInput.current?.blur();
					if (normalizedQuery !== "") return;
					changeSearchExpanded(false);
				};
				document.addEventListener("click", onClick);
				return () => {
					document.removeEventListener("click", onClick);
				};
			}, [
				normalizedQuery,
				wide,
				searchExpanded,
				searchOnExpand
			]);
			(0, react.useEffect)(() => {
				if (normalizedQuery === "") {
					setRemoteSearch({
						query: "",
						status: "idle",
						items: [],
						hasMore: false
					});
					return;
				}
				const controller = new AbortController();
				setRemoteSearch({
					query: normalizedQuery,
					status: "loading",
					items: [],
					hasMore: false
				});
				const timer = window.setTimeout(() => {
					searchSessions(normalizedQuery, controller.signal).then((result) => {
						if (controller.signal.aborted) return;
						setRemoteSearch({
							query: normalizedQuery,
							status: "ready",
							items: result.items,
							hasMore: result.hasMore
						});
					}).catch(() => {
						if (controller.signal.aborted) return;
						setRemoteSearch({
							query: normalizedQuery,
							status: "error",
							items: [],
							hasMore: false
						});
					});
				}, SEARCH_DEBOUNCE_MS);
				return () => {
					window.clearTimeout(timer);
					controller.abort();
				};
			}, [normalizedQuery, searchSessions]);
			const onSessionUnarchive = (sessionId) => {
				unarchiveSession(sessionId).catch((reason) => {
					console.warn("session unarchive rejected:", reason);
				});
			};
			return (0, react_jsx_runtime.jsxs)("div", {
				className: clsx(WorkspaceBrowser_module_css_default.root, !wide && WorkspaceBrowser_module_css_default.rail),
				children: [
					(0, react_jsx_runtime.jsxs)("div", {
						className: clsx(WorkspaceBrowser_module_css_default.sectionHeader, wide && searchSpacingMotionEnabled && WorkspaceBrowser_module_css_default.searchSpacingMotion),
						children: [
							wide && (0, react_jsx_runtime.jsx)("span", {
								className: clsx(WorkspaceBrowser_module_css_default.sectionLabel, WorkspaceBrowser_module_css_default.wide, searchExpanded && WorkspaceBrowser_module_css_default.sectionLabelHidden),
								children: groupBy === "flat" ? t("section.sessions") : t("section.workspaces")
							}),
							wide && (0, react_jsx_runtime.jsx)("div", {
								className: clsx(WorkspaceBrowser_module_css_default.searchSlot, searchExpanded && WorkspaceBrowser_module_css_default.searchSlotExpanded),
								children: (0, react_jsx_runtime.jsxs)("div", {
									ref: searchRoot,
									className: clsx(WorkspaceBrowser_module_css_default.search, searchExpanded && WorkspaceBrowser_module_css_default.searchExpanded),
									onClick: () => {
										closeAddWorkspace();
										changeSearchExpanded(true);
										searchInput.current?.focus();
									},
									children: [
										(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
											label: t("search"),
											shortcutKeys: searchShortcut?.keys,
											side: "bottom",
											delayMs: 500,
											disabled: searchExpanded,
											portal: true,
											children: (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: WorkspaceBrowser_module_css_default.searchButton,
												"aria-label": t("search.sessions.aria"),
												"aria-keyshortcuts": searchShortcut?.aria,
												"aria-expanded": searchExpanded,
												onClick: () => {
													requestSearch();
												},
												children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconSearchOutlineRegular, { size: searchExpanded ? 11 : 14 })
											})
										}),
										(0, react_jsx_runtime.jsx)("input", {
											ref: searchInput,
											className: WorkspaceBrowser_module_css_default.searchInput,
											type: "text",
											placeholder: t("search.placeholder"),
											maxLength: SEARCH_QUERY_MAX_CODE_UNITS,
											value: query,
											tabIndex: searchExpanded ? 0 : -1,
											onChange: (e) => {
												setQuery(sanitizeSearchQuery(e.target.value));
											},
											onKeyDown: (e) => {
												if (e.key !== "Escape") return;
												setQuery("");
												changeSearchExpanded(false);
											}
										}),
										searchExpanded && (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: WorkspaceBrowser_module_css_default.clearButton,
											"aria-label": t("search.clear"),
											onClick: (e) => {
												e.stopPropagation();
												setQuery("");
												changeSearchExpanded(false);
											},
											children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconCloseFillRegular, {})
										})
									]
								})
							}),
							(0, react_jsx_runtime.jsxs)("div", {
								className: clsx(WorkspaceBrowser_module_css_default.headerActions, wide && searchExpanded && WorkspaceBrowser_module_css_default.headerActionsHidden),
								children: [wide && (0, react_jsx_runtime.jsx)(ViewOptionsMenu, {
									groupBy,
									orderBy,
									archivedFilter,
									onGroupPick: actions.setGroupBy,
									onOrderPick: (mode) => {
										actions.setOrderBy(mode, activeSessionOrders);
									},
									onArchivedFilterPick: actions.setArchivedFilter,
									t
								}), directoryFlowAvailable && (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
									label: t("workspace.add"),
									shortcutKeys: addShortcut?.keys,
									side: "bottom",
									delayMs: 500,
									portal: true,
									children: (0, react_jsx_runtime.jsx)("button", {
										ref: wsPlusRef,
										type: "button",
										className: WorkspaceBrowser_module_css_default.iconButton,
										"aria-label": t("workspace.add"),
										"aria-keyshortcuts": addShortcut?.aria,
										onClick: () => {
											requestAddWorkspace();
										},
										children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconProjectAddOutlineRegular, { size: wide ? 16 : 18 })
									})
								})]
							}),
							(0, react_jsx_runtime.jsx)(WorkspacePickFlow, {
								t,
								open: wsPickerOpen,
								anchorRef: wsPlusRef,
								useWorkspaces,
								createWorkspace,
								useDirectoryFlow,
								renderDirectoryFlow: (owner) => renderSlot("sidebar.workspaces.directoryFlow", owner),
								addOnly: true,
								onBusyChange: setDirectoryBusy,
								side: "right",
								onPick: (workspaceId) => {
									closeAddWorkspace();
									startSession(workspaceId, { clearPreviousDraft: false });
								},
								onClose: () => {
									closeAddWorkspace();
								}
							})
						]
					}),
					!wide && (0, react_jsx_runtime.jsx)("div", {
						className: WorkspaceBrowser_module_css_default.search,
						children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
							label: t("search"),
							shortcutKeys: searchShortcut?.keys,
							portal: true,
							children: (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: WorkspaceBrowser_module_css_default.searchButton,
								"aria-label": t("search.sessions.aria"),
								"aria-keyshortcuts": searchShortcut?.aria,
								onClick: () => {
									requestSearch();
								},
								children: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconSearchOutlineRegular, { size: 18 })
							})
						})
					}),
					(0, react_jsx_runtime.jsx)("div", {
						className: WorkspaceBrowser_module_css_default.listArea,
						children: wide && (normalizedQuery !== "" ? (0, react_jsx_runtime.jsx)(SearchResults, {
							usePanelInfo,
							useSessionAccess,
							useSessions,
							useSessionStatus,
							open: openSearchResult,
							onUnarchive: onSessionUnarchive,
							workspaces,
							archivedSessionIds,
							archivedFilter,
							query: normalizedQuery,
							remote: remoteSearch,
							resultLimit: searchResultLimit,
							t
						}) : groupBy === "flat" ? (0, react_jsx_runtime.jsx)(FlatList, {
							useSessionAccess,
							usePanelInfo,
							list,
							sessionIds: orderedFlatSessionIds,
							openVolume,
							rowState,
							onLeaveArchivedOnly: leaveArchivedOnly,
							workspaceReady,
							animationResetKey: `${groupBy}/${orderBy}/${archivedFilter}`,
							useSessionStatus,
							open: guardedOpen,
							onSessionRenameRequest: requestSessionRename,
							renderSlot,
							openSessionMenu,
							useContextMenu,
							useContextMenuTarget,
							setSessionOrder: saveSessionOrder,
							revealSessionId,
							onSessionRevealed: acknowledgeSessionReveal,
							home,
							t
						}) : (0, react_jsx_runtime.jsx)(SessionTree, {
							useRemoteAccess,
							useSessionAccess,
							useWorkspaceAccess,
							usePanelInfo,
							openVolume,
							pinnedSessionIds,
							/* The board is constructed here, where every hook and action it
							   needs is in scope, and mounted inside SessionTree's scroll
							   container so it shares one scrollbar with the Workspace list. */
							/* The wide band owns the board; the 56px rail cannot fit it, but
							   it must still expose pinned Sessions, so it renders an entry
							   that expands the drawer instead of dropping the board. */
							board: wide ? (0, react_jsx_runtime.jsx)(Pinboard, {
								useWorkspaces,
								useSessions,
								useSessionStatus,
								open,
								openSessionMenu,
								useStore,
								actions,
								pin,
								unpin,
								home,
								renderSlot,
								layoutReady,
								t
							}) : (0, react_jsx_runtime.jsx)(RailPinEntry, {
								useWorkspaces,
								expandSidebar,
								t
							}),
							list,
							shortcuts,
							useSessionStatus,
							onSessionRenameRequest: requestSessionRename,
							renderSlot,
							openSessionMenu,
							useContextMenu,
							openWorkspaceMenu,
							useContextMenuTarget,
							workspaces: orderedWorkspaces,
							ungroupedSessionIds: orderedUngroupedSessionIds,
							workspaceReady,
							nestWorkspaces: groupBy === "workspace-tree",
							animationResetKey: `${groupBy}/${orderBy}/${archivedFilter}`,
							groupExpansion,
							setGroupExpanded: actions.setGroupExpanded,
							setSessionOrder: saveSessionOrder,
							rowState,
							onLeaveArchivedOnly: leaveArchivedOnly,
							startSession,
							open: guardedOpen,
							insertWorkspaceBefore,
							revealSessionId,
							onSessionRevealed: acknowledgeSessionReveal,
							home,
							t
						}))
					}),
					workspaceActionRequest !== null && (0, react_jsx_runtime.jsx)(WorkspaceDialogs, {
						request: workspaceActionRequest,
						workspaces,
						renameWorkspace,
						deleteWorkspace,
						settleWorkspaceAction,
						t
					}, `${workspaceActionRequest.action}/${workspaceActionRequest.workspaceId}`)
				]
			});
		}
		//#endregion
		//#region lib/types/client/session-actions/ArchiveSession.js
		/** Archive hover button and confirmation for stopping the Session’s running work. */
		/**
		* Hover button (order 100): archive, or restore an archived row. Absent while the Session's access
		* snapshot excludes that toggle.
		* @param props - owner share, the access Hook, and the archive share.
		* @returns the button, or nothing when the caller may not toggle this Session's archival.
		*/
		function ArchiveSessionRowButton({ sessionId, useArchived, useSessionAccess, archiveSession, unarchiveSession, t }) {
			const archived = useArchived((set) => set.has(sessionId));
			if (!useSessionAccess(sessionId, archived ? "workspace/unarchiveSession" : "workspace/archiveSession")) return null;
			return (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
				label: t(archived ? "actions.unarchive" : "actions.archive"),
				side: "bottom",
				align: "end",
				delayMs: 500,
				portal: true,
				children: (0, react_jsx_runtime.jsx)("button", {
					type: "button",
					className: Rows_module_css_default.iconButton,
					"aria-label": t(archived ? "menu.unarchiveSession" : "menu.archiveSession"),
					onClick: () => {
						(archived ? unarchiveSession : archiveSession)(sessionId);
					},
					children: archived ? (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconUnarchiveOutlineRegular, { size: 14 }) : (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconArchiveOutlineRegular, { size: 14 })
				})
			});
		}
		/**
		* The `shell.overlay` entry: nothing while no confirmation is pending,
		* otherwise one dialog per request (keyed by the Session). Confirming asks
		* the Host to stop the listed work and archive; cancelling leaves the
		* Session running and visible.
		* @param props - the request hook, its settlement, the stop-and-archive hop, and the locale seat.
		* @returns the open dialog, or null.
		*/
		function SessionArchiveConfirmDialog({ useArchiveRequest, settleSessionArchive, stopAndArchiveSession, t }) {
			const request = useArchiveRequest((pending) => pending);
			if (request === null) return null;
			return (0, react_jsx_runtime.jsx)(ArchiveConfirmForm, {
				request,
				stopAndArchiveSession,
				onSettle: settleSessionArchive,
				t
			}, request.sessionId);
		}
		/** One request's dialog: in-flight and error state die with it. */
		function ArchiveConfirmForm({ request, stopAndArchiveSession, onSettle, t }) {
			const [archiving, setArchiving] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(null);
			const close = () => {
				if (archiving) return;
				onSettle();
			};
			const confirm = () => {
				setArchiving(true);
				setError(null);
				stopAndArchiveSession(request.sessionId).then(() => {
					setArchiving(false);
					onSettle();
				}).catch((reason) => {
					setArchiving(false);
					setError(reason instanceof Error ? reason.message : String(reason));
				});
			};
			return (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: true,
				onClose: close,
				closeLabel: t("close"),
				title: t("archive.confirm.title"),
				description: t("archive.confirm.desc", { title: request.displayTitle }),
				footer: (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					disabled: archiving,
					onClick: close,
					children: t("cancel")
				}), (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					className: WorkspaceBrowser_module_css_default.deleteAction,
					disabled: archiving,
					onClick: confirm,
					children: t("archive.confirm.action")
				})] }),
				children: [
					(0, react_jsx_runtime.jsx)("ul", {
						className: WorkspaceBrowser_module_css_default.archiveActivity,
						"aria-label": t("archive.confirm.activity"),
						children: request.activity.map((entry, index) => (0, react_jsx_runtime.jsx)("li", { children: activityLine(entry, t) }, `${entry.kind}-${String(index)}`))
					}),
					archiving && (0, react_jsx_runtime.jsx)("div", {
						className: WorkspaceBrowser_module_css_default.deleteStatus,
						role: "status",
						children: t("archive.confirm.pending")
					}),
					error !== null && (0, react_jsx_runtime.jsx)("div", {
						className: WorkspaceBrowser_module_css_default.renameError,
						role: "alert",
						children: error
					})
				]
			});
		}
		/**
		* One family's line: its count and the items' labels (ids when a family
		* carries no label). A family this dictionary does not know — a provider
		* merged into the kind map — falls through to the generic line.
		*/
		function activityLine(entry, t) {
			const items = entry.items ?? [];
			const n = items.length;
			const names = items.map((item) => item.label ?? item.id).join(t("archive.confirm.listSeparator"));
			const plural = n === 1 ? "one" : "other";
			switch (entry.kind) {
				case "turn": return t("archive.confirm.turn");
				case "subagent": return t(`archive.confirm.subagents.${plural}`, {
					n,
					names
				});
				case "job": return t(`archive.confirm.jobs.${plural}`, {
					n,
					names
				});
				case "schedule": return t(`archive.confirm.schedules.${plural}`, {
					n,
					names
				});
				default: return t(`archive.confirm.other.${plural}`, {
					kind: entry.kind,
					n
				});
			}
		}
		//#endregion
		//#region lib/types/client/session-actions/derived.js
		/**
		* Project one observable into another, recomputing only when the source
		* snapshot changes identity, so consumers that select from the projection
		* (a Set lookup per row) never rebuild it per read.
		* @param source - the observable to project.
		* @param project - pure projection of one source snapshot.
		* @returns the projected observable, subscribing through the source.
		*/
		function derive(source, project) {
			let seen;
			let value;
			return {
				getSnapshot: () => {
					const snapshot = source.getSnapshot();
					if (value === void 0 || snapshot !== seen) {
						seen = snapshot;
						value = project(snapshot);
					}
					return value;
				},
				subscribe: (listener) => source.subscribe(listener)
			};
		}
		//#endregion
		//#region lib/types/client/session-actions/context-menus.js
		/**
		* Register built-in actions while retaining the legacy Slot for external components.
		* @param ctx - workspace plugin context owning menus, access, membership, and locale.
		* @param actions - shared row and dialog callbacks; execution always uses the captured Session.
		*/
		function registerSessionMenus(ctx, actions) {
			const t = ctx.locale.bind("workspace");
			const register = (id, order, endpoints, resolve) => {
				ctx.effect(() => ctx.contextMenus.register({
					id: `session.${id}`,
					target: "session",
					order,
					observe: ({ sessionId }) => [
						ctx.workspaces.list,
						ctx.locale,
						...endpoints.map((action) => ctx.remoteAccess.source("session", sessionId, action))
					],
					resolve
				}), `ui-workspace: ${id} menu`);
			};
			const allowed = (target, action) => ctx.remoteAccess.source("session", target.sessionId, action).getSnapshot();
			const archived = (target) => ctx.workspaces.list.getSnapshot().archivedSessionIds.includes(target.sessionId);
			register("pin", 100, ["workspace/pinSession", "workspace/unpinSession"], (target) => {
				const pinned = ctx.workspaces.list.getSnapshot().pinnedSessionIds.includes(target.sessionId);
				if (archived(target) || !allowed(target, pinned ? "workspace/unpinSession" : "workspace/pinSession")) return [];
				return [{
					id: "pin",
					label: t(pinned ? "menu.unpinSession" : "menu.pinSession"),
					icon: { key: pinned ? "workspace.unpin" : "workspace.pin" },
					run: () => {
						(pinned ? actions.unpinSession : actions.pinSession)(target.sessionId);
					}
				}];
			});
			register("rename", 200, ["session/rename"], (target) => allowed(target, "session/rename") ? [{
				id: "rename",
				label: t("rename"),
				icon: { key: "workspace.rename" },
				commandId: "session.rename",
				run: () => {
					actions.requestSessionRename(target.sessionId, target.displayTitle);
				}
			}] : []);
			register("fork", 300, ["session/fork"], (target) => allowed(target, "session/fork") ? [{
				id: "fork",
				label: t("menu.fork"),
				icon: { key: "workspace.fork" },
				commandId: "session.fork",
				run: () => {
					actions.forkSession(target.sessionId);
				}
			}] : []);
			register("id", 450, [], (target) => [{
				id: "copy",
				label: t("menu.sessionId"),
				icon: { key: "workspace.copy" },
				separatorBefore: true,
				run: () => actions.copySessionId(target.sessionId)
			}]);
			register("archive", 600, ["workspace/archiveSession", "workspace/unarchiveSession"], (target) => {
				const restoring = archived(target);
				if (!allowed(target, restoring ? "workspace/unarchiveSession" : "workspace/archiveSession")) return [];
				return [{
					id: "archive",
					label: t(restoring ? "menu.unarchiveSession" : "menu.archiveSession"),
					icon: { key: restoring ? "workspace.unarchive" : "workspace.archive" },
					separatorBefore: true,
					afterContent: true,
					...restoring ? {} : { commandId: "session.archive" },
					run: () => {
						(restoring ? actions.unarchiveSession : actions.archiveSession)(target.sessionId);
					}
				}];
			});
		}
		//#endregion
		//#region lib/types/client/session-actions/PinSession.js
		/** Session pin hover button over the workspace owner’s shared callbacks. */
		/** The row's pin and archive membership, one Set lookup each, and whether its access allows the toggle. */
		function usePinState({ sessionId, usePinned, useArchived, useSessionAccess }) {
			const pinned = usePinned((set) => set.has(sessionId));
			return {
				pinned,
				archived: useArchived((archived) => archived.has(sessionId)),
				allowed: useSessionAccess(sessionId, pinned ? "workspace/unpinSession" : "workspace/pinSession")
			};
		}
		/**
		* Hover button (order 200), also visible without hover when pinned; absent on
		* archived rows and while the Session's access snapshot excludes that toggle.
		* Tooltip forwards the class to the button. Keep that button directly inside
		* the display-contents slot anchor so hoverless rows can retain the Unpin action.
		* @param props - owner share, the access Hook, and the pin share.
		* @returns the button, or null for an archived or refused Session.
		*/
		function PinSessionRowButton(props) {
			const { sessionId, pinSession, unpinSession, t } = props;
			const { pinned, archived, allowed } = usePinState(props);
			if (archived || !allowed) return null;
			return (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
				label: t(pinned ? "actions.unpin" : "actions.pin"),
				side: "bottom",
				align: "end",
				delayMs: 500,
				portal: true,
				children: (0, react_jsx_runtime.jsx)("button", {
					type: "button",
					className: clsx(Rows_module_css_default.iconButton, pinned && Rows_module_css_default.pinnedAction),
					"aria-label": t(pinned ? "menu.unpinSession" : "menu.pinSession"),
					onClick: () => {
						(pinned ? unpinSession : pinSession)(sessionId);
					},
					children: pinned ? (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconPinFillRegular, { size: 14 }) : (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconPinOutlineRegular, { size: 14 })
				})
			});
		}
		//#endregion
		//#region lib/types/client/session-actions/RenameSession.js
		/** Rename dialog shared by Session menus, shortcuts, and title double-clicks. */
		/**
		* The `shell.overlay` entry: nothing while no rename is requested, otherwise
		* one dialog per request (keyed by the Session, so a new request starts a
		* fresh draft). Sessions have no client-side name-conflict rule (the host
		* normalizes), and unlike Workspace rename an unchanged title is NOT
		* blocked. An unnamed Session starts with an empty draft and requires a name.
		* @param props - the request hook, its settlement, the rename hop, and the locale seat.
		* @returns the open dialog, or null.
		*/
		function SessionRenameDialog({ useRenameRequest, settleSessionRename, renameSession, t }) {
			const request = useRenameRequest((pending) => pending);
			if (request === null) return null;
			return (0, react_jsx_runtime.jsx)(RenameForm, {
				request,
				renameSession,
				onSettle: settleSessionRename,
				t
			}, request.sessionId);
		}
		/** One request's dialog: the draft seeds from the request on mount; in-flight and error state die with it. */
		function RenameForm({ request, renameSession, onSettle, t }) {
			const [draft, setDraft] = (0, react.useState)(request.currentTitle);
			const [renaming, setRenaming] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(null);
			const composingRef = (0, react.useRef)(false);
			const trimmed = draft.trim();
			const blocked = renaming || trimmed === "";
			const close = () => {
				if (renaming) return;
				onSettle();
			};
			const confirm = () => {
				if (blocked) return;
				setRenaming(true);
				setError(null);
				renameSession(request.sessionId, trimmed).then(() => {
					setRenaming(false);
					onSettle();
				}).catch((reason) => {
					setRenaming(false);
					setError(reason instanceof Error ? reason.message : String(reason));
				});
			};
			return (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: true,
				onClose: close,
				closeLabel: t("close"),
				title: t("rename.session.title"),
				footer: (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [(0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					disabled: renaming,
					onClick: close,
					children: t("cancel")
				}), (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "primary",
					disabled: blocked,
					onClick: confirm,
					children: t("rename")
				})] }),
				children: [(0, react_jsx_runtime.jsx)("input", {
					className: WorkspaceBrowser_module_css_default.renameInput,
					value: draft,
					"aria-label": t("field.sessionName"),
					"data-modal-autofocus": true,
					disabled: renaming,
					onFocus: (e) => {
						e.target.select();
					},
					onChange: (e) => {
						setDraft(e.target.value);
						setError(null);
					},
					onCompositionStart: () => {
						composingRef.current = true;
					},
					onCompositionEnd: () => {
						composingRef.current = false;
					},
					onKeyDown: (e) => {
						if (e.key === "Enter" && !composingRef.current) {
							e.preventDefault();
							confirm();
						}
					}
				}), error !== null && (0, react_jsx_runtime.jsx)("div", {
					className: WorkspaceBrowser_module_css_default.renameError,
					role: "alert",
					children: error
				})]
			});
		}
		//#endregion
		//#region lib/types/client/session-actions/RowActionToast.js
		/**
		* Dispatch the current notice without interpreting its business payload.
		* @param props - Current notice, dismissal, and the declared keyed renderer.
		* @returns The selected notice presentation, or nothing.
		*/
		function RowActionToast({ useToast, dismissToast, renderSlot }) {
			const notice = useToast((current) => current);
			if (notice === null) return null;
			return renderSlot("workspace.toast", {
				...notice,
				dismissToast
			}, { entryKey: notice.kind });
		}
		//#endregion
		//#region lib/types/client/toast/Toast.js
		/** One presentation Factory and the adapters for keyed Workspace notices. */
		/**
		* Render one notice using the shared Factory.
		* @param props - Keyed payload, injected display mapping, locale, and Factory renderer.
		* @returns The shared Toast occurrence.
		*/
		function ToastEntry(props) {
			const { dismissToast, display, t, renderFactorySlot, seq } = props;
			return renderFactorySlot("workspace.toast.content", {
				...display(props, t, dismissToast),
				seq,
				onDone: dismissToast
			});
		}
		/**
		* Keep the archive filter action reactive without subscribing unrelated notices.
		* @param props - Archive notice, display mapping, and the existing viewing store.
		* @returns The shared Toast occurrence with its current actions.
		*/
		function ArchiveToastEntry(props) {
			const { dismissToast, display, filterAction, useStore, t, renderFactorySlot, seq } = props;
			const archivedVisible = useStore((state) => (state.archivedFilter ?? "default") !== "default");
			const fields = display(props, t, dismissToast);
			return renderFactorySlot("workspace.toast.content", {
				...fields,
				actions: [...fields.actions ?? [], ...archivedVisible ? [] : [filterAction(t, dismissToast)]],
				seq,
				onDone: dismissToast
			});
		}
		/**
		* Present plain display data with the shared primitive's timing and portal.
		* @param props - Localized display fields, display identity, and dismissal.
		* @returns One Toast, remounted only for a new display identity.
		*/
		function WorkspaceToast({ seq, text, tone, holdMs, actions, onDone }) {
			return (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Toast, {
				text,
				onDone,
				...tone === "success" ? { tone: "success" } : {},
				...tone === "warning" ? { icon: (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconWarningOutlineRegular, {}) } : {},
				...holdMs === void 0 ? {} : { holdMs },
				...actions === void 0 ? {} : { actions }
			}, seq);
		}
		//#endregion
		//#region lib/types/client/toast/register.js
		/** Register notice presentations with their business-owned display fields and actions.
		* @param ctx - Workspace plugin context.
		* @param viewStore - Viewing store, read only by archive notices.
		* @param actions - Archive and source-opening callbacks.
		*/
		function registerToasts(ctx, viewStore, actions) {
			const archiveFilterAction = (t, dismiss) => ({
				prefix: t("toast.archivedOr"),
				label: t("toast.archivedFilter"),
				onClick: () => {
					dismiss();
					actions.showArchived();
				}
			});
			ctx.slots.registerFactory({
				name: "workspace.toast.content",
				scope: "root"
			}, WorkspaceToast);
			ctx.slots.inject("workspace.toast", function* () {
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "sessionIdCopied",
					locale: "workspace",
					inject: () => ({ display: (_notice, t) => ({
						text: t("toast.sessionIdCopied"),
						tone: "success"
					}) })
				}, ToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "sessionIdCopyFailed",
					locale: "workspace",
					inject: () => ({ display: (_notice, t) => ({
						text: t("toast.sessionIdCopyFailed"),
						tone: "warning"
					}) })
				}, ToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "pinFailed",
					locale: "workspace",
					inject: () => ({ display: (_notice, t) => ({
						text: t("toast.pinFailed"),
						tone: "warning"
					}) })
				}, ToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "unpinFailed",
					locale: "workspace",
					inject: () => ({ display: (_notice, t) => ({
						text: t("toast.unpinFailed"),
						tone: "warning"
					}) })
				}, ToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "archivedNotOpenable",
					locale: "workspace",
					inject: () => ({ display: (_notice, t) => ({
						text: t("toast.archivedNotOpenable"),
						tone: "warning"
					}) })
				}, ToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "defaultWorkspaceFailed",
					locale: "workspace",
					inject: () => ({ display: (_notice, t) => ({
						text: t("defaultWorkspace.failed"),
						tone: "warning"
					}) })
				}, ToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "shortcutForkFailed",
					locale: "workspace",
					inject: () => ({ display: (notice, t) => ({
						text: t(notice.reason === "unavailable" ? "shortcut.noCompletedTurn" : "shortcut.forkFailed"),
						tone: "plain"
					}) })
				}, ToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "createFailed",
					locale: "workspace",
					inject: () => ({ display: (notice, t) => ({
						text: t("toast.createFailed", { message: notice.message }),
						tone: "warning",
						holdMs: 6e3
					}) })
				}, ToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "forkRequiresOpen",
					locale: "workspace",
					inject: () => ({ display: (notice, t, dismiss) => ({
						text: t("toast.forkRequiresOpen"),
						tone: "warning",
						holdMs: 6e3,
						actions: [{
							label: t("toast.openForkSource"),
							onClick: () => {
								dismiss();
								actions.openForkSource(notice.sessionId);
							}
						}]
					}) })
				}, ToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "archived",
					locale: "workspace",
					store: viewStore,
					inject: () => ({
						display: (notice, t, dismiss) => ({
							text: t("toast.archived"),
							tone: "success",
							holdMs: 6e3,
							actions: [{
								label: t("toast.archivedUndo"),
								onClick: () => {
									dismiss();
									actions.undoArchive(notice.sessionId);
								}
							}]
						}),
						filterAction: archiveFilterAction
					})
				}, ArchiveToastEntry);
				yield ctx.slots.register({
					name: "workspace.toast",
					key: "stoppedAndArchived",
					locale: "workspace",
					store: viewStore,
					inject: () => ({
						display: (notice, t, dismiss) => ({
							text: t("toast.stoppedAndArchived"),
							tone: "success",
							holdMs: 6e3,
							actions: [{
								label: t("toast.archivedUndo"),
								onClick: () => {
									dismiss();
									actions.undoArchive(notice.sessionId);
								}
							}]
						}),
						filterAction: archiveFilterAction
					})
				}, ArchiveToastEntry);
			});
		}
		//#endregion
		//#region lib/types/client/locales.js
		/**
		* `workspace` namespace dictionaries: the browsing region (section header,
		* search, tree rows, dialogs) and the pick/add flow. Runtime failure
		* messages (wire error strings) pass through untranslated by policy.
		*/
		/** Simplified Chinese dictionary (the key-set source of truth). */
		const zh = {
			"defaultWorkspace.failed": "无法创建默认工作区，请通过“选择工作区”选择文件夹",
			"draft.workspaceRequired": "请先选择工作区",
			"draft.initializationFailed": "暂时无法填入草稿，请稍后重试",
			"group.ungrouped": "未分组",
			"session.new": "新会话",
			"session.untitled": "未命名",
			"shortcut.noSession": "请先选择一个会话",
			"shortcut.noPicker": "目录选择器不可用",
			"shortcut.directoryBusy": "正在选择或添加工作区",
			"shortcut.noCompletedTurn": "当前会话没有已结束的轮次",
			"shortcut.forkFailed": "无法分叉会话，请重试",
			"section.workspaces": "工作区",
			"pinned.title": "置顶",
			"recent.title": "最近活动",
			"recent.expand": "展开最近活动",
			"recent.collapseSection": "收起最近活动",
			"recent.showMore": "再显示 {n} 条",
			"recent.collapse": "收起",
			"recent.empty": "还没有会话",
			"pinned.railOpen": "展开置顶会话",
			"pinned.waiting.approval": "等待你确认",
			"pinned.waiting.question": "等待你回答",
			"pinned.waiting.plan-review": "等待你审阅计划",
			"pinned.unpin": "取消置顶",
			"pinned.ungrouped": "未分组",
			"pinned.groups": "分组",
			"pinned.noGroups": "还没有分组，点 + 新建",
			"pinned.removeFromGroup": "移出分组",
			"pinned.addGroup": "新建分组",
			"pinned.groupName": "分组名称",
			"pinned.confirm": "确定",
			"pinned.removeGroup": "删除分组",
			"pinned.emptyGroup": "把会话拖进这里",
			"volumes.show": "展开这一会话的往期卷（{n}）",
			"volumes.hide": "收起往期卷",
			"section.sessions": "会话",
			"viewOptions.label": "视图选项",
			"groupBy.label": "分组方式",
			"groupBy.workspace": "按工作区",
			"groupBy.workspaceTree": "按工作区树",
			"groupBy.flat": "单列表",
			"orderBy.label": "排序方式",
			"orderBy.manual": "手动排序",
			"orderBy.updated": "最近更新",
			"filterBy.label": "筛选会话",
			"viewOptions.hideArchived": "隐藏已归档",
			"viewOptions.showArchived": "全部对话（显示已归档）",
			"viewOptions.onlyArchived": "仅显示已归档",
			"sessions.expand": "展开其余 {n} 个会话",
			"sessions.collapse": "收起",
			"empty.none": "暂无会话",
			"empty.noneArchived": "暂无已归档会话",
			"empty.viewOthers": "查看其他会话",
			"empty.noMatches": "无匹配结果",
			"workspace.add": "添加工作区",
			"search.sessions.aria": "搜索会话",
			"search.placeholder": "搜索会话名称",
			"search.clear": "清除搜索",
			"search.results.aria": "搜索结果",
			"search.pending": "正在搜索会话历史…",
			"search.noMatches": "无匹配会话",
			"search.hasMore": "仅显示前 {n} 条结果，请缩小搜索范围。",
			"menu.addWorkspace": "添加工作区…",
			"picker.loading": "正在加载工作区…",
			"conflict.named": "已存在名为“{name}”的工作区。",
			"folderError.title": "无法打开文件夹",
			"folderError.retry": "重新选择",
			"rename": "重命名",
			"rename.workspace.title": "重命名工作区",
			"rename.session.title": "重命名会话",
			"field.workspaceName": "工作区名称",
			"field.sessionName": "会话名称",
			"delete.workspace": "删除工作区",
			"delete.desc": "将把“{name}”从工作区列表中移除。文件夹与会话记录会保留，其会话将显示在“未分组”下。",
			"delete.pending": "正在删除工作区…",
			"menu.fork": "分叉会话",
			"menu.archiveSession": "归档会话",
			"menu.unarchiveSession": "取消归档",
			"menu.pinSession": "置顶会话",
			"menu.unpinSession": "取消置顶",
			"menu.sessionId": "复制 Session ID",
			"toast.sessionIdCopied": "Session ID 已复制",
			"toast.sessionIdCopyFailed": "复制失败，请重试",
			"row.archived": "已归档",
			"row.pinned": "已置顶",
			"toast.archivedNotOpenable": "已归档对话暂时无法查看，请取消归档后查看",
			"toast.archived": "会话已归档，可",
			"toast.stoppedAndArchived": "已停止并归档，可",
			"archive.confirm.title": "停止并归档此会话？",
			"archive.confirm.desc": "“{title}”仍有正在进行的工作。归档会先停止这些工作；之后可在侧栏筛选“全部对话（显示已归档）”中恢复会话，被停止的工作不会自动继续。",
			"archive.confirm.activity": "将被停止的工作",
			"archive.confirm.turn": "进行中的回合",
			"archive.confirm.subagents.one": "{n} 个运行中的子智能体：{names}",
			"archive.confirm.subagents.other": "{n} 个运行中的子智能体：{names}",
			"archive.confirm.jobs.one": "{n} 个后台任务：{names}",
			"archive.confirm.jobs.other": "{n} 个后台任务：{names}",
			"archive.confirm.schedules.one": "{n} 条定时提醒：{names}",
			"archive.confirm.schedules.other": "{n} 条定时提醒：{names}",
			"archive.confirm.other.one": "{n} 项其他工作（{kind}）",
			"archive.confirm.other.other": "{n} 项其他工作（{kind}）",
			"archive.confirm.listSeparator": "、",
			"archive.confirm.action": "停止并归档",
			"archive.confirm.pending": "正在停止并归档…",
			"toast.archivedUndo": "撤销",
			"toast.archivedOr": "或",
			"toast.archivedFilter": "筛选已归档会话",
			"toast.pinFailed": "置顶失败，请稍后重试",
			"toast.unpinFailed": "取消置顶失败，请稍后重试",
			"toast.createFailed": "新建会话失败：{message}",
			"toast.forkRequiresOpen": "请先打开原会话完成迁移，再创建分支",
			"toast.openForkSource": "打开原会话",
			"sessions.count.one": "{n} 个会话",
			"sessions.count.other": "{n} 个会话",
			"actions.workspace.aria": "工作区“{name}”的操作",
			"actions.session.aria": "会话“{name}”的操作",
			"actions.archive": "归档会话",
			"actions.unarchive": "取消归档",
			"actions.pin": "置顶会话",
			"actions.unpin": "取消置顶",
			"actions.newSession": "新会话",
			"actions.newSession.aria": "在“{name}”中新建会话",
			"status.running": "进行中",
			"status.subagentsRunning.one": "{n} 个子智能体运行中",
			"status.subagentsRunning.other": "{n} 个子智能体运行中",
			"status.idle": "空闲",
			"status.waitingApproval": "等待审批",
			"status.planReview": "计划待审",
			"status.waitingAnswer": "等待回答",
			"status.compact.approval": "待审批",
			"status.compact.planReview": "计划待审",
			"status.compact.answer": "待回答",
			"status.completed": "已完成",
			"hover.created": "创建于 {time}",
			"hover.copied": "已复制",
			"date.ymd": "{y}年{m}月{d}日",
			"time.now": "刚刚",
			"time.minutes": "{n}分钟",
			"time.hours": "{n}小时",
			"time.days": "{n}天",
			"time.months": "{n}个月",
			"time.years": "{n}年",
			"time.ago": "{t}前"
		};
		/** English dictionary, checked complete against the zh key set. */
		const en = {
			"defaultWorkspace.failed": "Unable to create default workspace. Use Choose workspace to select a folder.",
			"draft.workspaceRequired": "Choose a workspace first.",
			"draft.initializationFailed": "Could not fill the draft. Please try again shortly.",
			"group.ungrouped": "Ungrouped",
			"session.new": "New Session",
			"session.untitled": "Untitled",
			"shortcut.noSession": "Select a session first",
			"shortcut.noPicker": "Directory picker unavailable",
			"shortcut.directoryBusy": "Selecting or adding a workspace",
			"shortcut.noCompletedTurn": "This session has no completed turn",
			"shortcut.forkFailed": "Could not fork the session. Try again.",
			"section.workspaces": "Workspaces",
			"pinned.title": "Pinned",
			"recent.title": "Recent",
			"recent.expand": "Expand recent activity",
			"recent.collapseSection": "Collapse recent activity",
			"recent.showMore": "Show {n} more",
			"recent.collapse": "Show less",
			"recent.empty": "No sessions yet",
			"pinned.railOpen": "Show pinned sessions",
			"pinned.waiting.approval": "Waiting for your approval",
			"pinned.waiting.question": "Waiting for your answer",
			"pinned.waiting.plan-review": "Waiting for your plan review",
			"pinned.unpin": "Unpin",
			"pinned.ungrouped": "Ungrouped",
			"pinned.groups": "Groups",
			"pinned.noGroups": "No groups yet — press + to add one",
			"pinned.removeFromGroup": "Remove from group",
			"pinned.addGroup": "New group",
			"pinned.groupName": "Group name",
			"pinned.confirm": "Confirm",
			"pinned.removeGroup": "Delete group",
			"pinned.emptyGroup": "Drop sessions here",
			"volumes.show": "Show this conversation’s earlier volumes ({n})",
			"volumes.hide": "Hide earlier volumes",
			"section.sessions": "Sessions",
			"viewOptions.label": "View options",
			"groupBy.label": "Group by",
			"groupBy.workspace": "WorkSpace",
			"groupBy.workspaceTree": "Workspace Tree",
			"groupBy.flat": "In one list",
			"orderBy.label": "Order by",
			"orderBy.manual": "Manual",
			"orderBy.updated": "Last updated",
			"filterBy.label": "Filter sessions",
			"viewOptions.hideArchived": "Hide archived",
			"viewOptions.showArchived": "All conversations (show archived)",
			"viewOptions.onlyArchived": "Archived only",
			"sessions.expand": "Show {n} more sessions",
			"sessions.collapse": "Show less",
			"empty.none": "No sessions yet",
			"empty.noneArchived": "No archived sessions yet",
			"empty.viewOthers": "View other sessions",
			"empty.noMatches": "No matches",
			"workspace.add": "Add workspace",
			"search.sessions.aria": "Search sessions",
			"search.placeholder": "Search session names",
			"search.clear": "Clear search",
			"search.results.aria": "Search results",
			"search.pending": "Searching session history…",
			"search.noMatches": "No matching sessions",
			"search.hasMore": "Showing the first {n} results. Narrow your search.",
			"menu.addWorkspace": "Add workspace…",
			"picker.loading": "Loading workspaces…",
			"conflict.named": "A workspace named “{name}” already exists.",
			"folderError.title": "Couldn’t open folder",
			"folderError.retry": "Choose again",
			"rename": "Rename",
			"rename.workspace.title": "Rename workspace",
			"rename.session.title": "Rename session",
			"field.workspaceName": "Workspace name",
			"field.sessionName": "Session name",
			"delete.workspace": "Delete workspace",
			"delete.desc": "This removes “{name}” from the workspace list. The folder and session logs will be kept. Its sessions will appear under Ungrouped.",
			"delete.pending": "Deleting workspace…",
			"menu.fork": "Fork session",
			"menu.archiveSession": "Archive session",
			"menu.unarchiveSession": "Unarchive session",
			"menu.pinSession": "Pin session",
			"menu.unpinSession": "Unpin session",
			"menu.sessionId": "Copy Session ID",
			"toast.sessionIdCopied": "Session ID copied",
			"toast.sessionIdCopyFailed": "Copy failed. Try again.",
			"row.archived": "Archived",
			"row.pinned": "Pinned",
			"toast.archivedNotOpenable": "Archived sessions cannot be opened. Unarchive it to view.",
			"toast.archived": "Session archived. You can ",
			"toast.stoppedAndArchived": "Session stopped and archived. You can ",
			"archive.confirm.title": "Stop and archive this session?",
			"archive.confirm.desc": "“{title}” still has work in progress. Archiving stops it first; you can restore the session later from the “All conversations (show archived)” filter in the sidebar, and the stopped work will not resume on its own.",
			"archive.confirm.activity": "Work that will be stopped",
			"archive.confirm.turn": "The turn in progress",
			"archive.confirm.subagents.one": "{n} running subagent: {names}",
			"archive.confirm.subagents.other": "{n} running subagents: {names}",
			"archive.confirm.jobs.one": "{n} background job: {names}",
			"archive.confirm.jobs.other": "{n} background jobs: {names}",
			"archive.confirm.schedules.one": "{n} scheduled reminder: {names}",
			"archive.confirm.schedules.other": "{n} scheduled reminders: {names}",
			"archive.confirm.other.one": "{n} other item of work ({kind})",
			"archive.confirm.other.other": "{n} other items of work ({kind})",
			"archive.confirm.listSeparator": ", ",
			"archive.confirm.action": "Stop and archive",
			"archive.confirm.pending": "Stopping and archiving…",
			"toast.archivedUndo": "undo",
			"toast.archivedOr": " or ",
			"toast.archivedFilter": "filter archived sessions",
			"toast.pinFailed": "Pin failed. Try again later.",
			"toast.unpinFailed": "Unpin failed. Try again later.",
			"toast.createFailed": "New session failed: {message}",
			"toast.forkRequiresOpen": "Open the original session to complete migration before creating a branch.",
			"toast.openForkSource": "Open original session",
			"sessions.count.one": "{n} session",
			"sessions.count.other": "{n} sessions",
			"actions.workspace.aria": "Workspace actions for {name}",
			"actions.session.aria": "Session actions for {name}",
			"actions.archive": "Archive",
			"actions.unarchive": "Unarchive",
			"actions.pin": "Pin",
			"actions.unpin": "Unpin",
			"actions.newSession": "New session",
			"actions.newSession.aria": "New session in {name}",
			"status.running": "Running",
			"status.subagentsRunning.one": "{n} subagent running",
			"status.subagentsRunning.other": "{n} subagents running",
			"status.idle": "Idle",
			"status.waitingApproval": "Waiting for approval",
			"status.planReview": "Plan awaiting review",
			"status.waitingAnswer": "Waiting for answer",
			"status.compact.approval": "Approval",
			"status.compact.planReview": "Plan review",
			"status.compact.answer": "Answer",
			"status.completed": "Completed",
			"hover.created": "Created {time}",
			"hover.copied": "Copied",
			"date.ymd": "{y}-{m}-{d}",
			"time.now": "now",
			"time.minutes": "{n}min",
			"time.hours": "{n}h",
			"time.days": "{n}d",
			"time.months": "{n}mo",
			"time.years": "{n}y",
			"time.ago": "{t} ago"
		};
		/** Japanese copy, checked against the English keys. */
		const ja = {
			"defaultWorkspace.failed": "デフォルトのワークスペースを作成できません。ワークスペースを選択してフォルダーを選んでください。",
			"draft.workspaceRequired": "先にワークスペースを選択してください。",
			"draft.initializationFailed": "下書きを埋め込めませんでした。しばらくしてからもう一度お試しください。",
			"group.ungrouped": "グループなし",
			"session.new": "新しいセッション",
			"session.untitled": "無題",
			"shortcut.noSession": "先にセッションを選択してください",
			"shortcut.noPicker": "ディレクトリピッカーを利用できません",
			"shortcut.directoryBusy": "ワークスペースを選択または追加しています",
			"shortcut.noCompletedTurn": "このセッションには完了したターンがありません",
			"shortcut.forkFailed": "セッションをフォークできませんでした。もう一度お試しください。",
			"section.workspaces": "ワークスペース",
			"pinned.title": "ピン留め",
			"pinned.railOpen": "ピン留めを表示",
			"pinned.waiting.approval": "承認待ち",
			"pinned.waiting.question": "回答待ち",
			"pinned.waiting.plan-review": "計画のレビュー待ち",
			"pinned.unpin": "ピン留めを解除",
			"pinned.ungrouped": "未分類",
			"pinned.groups": "グループ",
			"pinned.noGroups": "グループがありません。＋で作成",
			"pinned.removeFromGroup": "グループから外す",
			"pinned.addGroup": "グループを作成",
			"pinned.groupName": "グループ名",
			"pinned.confirm": "確定",
			"pinned.removeGroup": "グループを削除",
			"pinned.emptyGroup": "ここにセッションをドロップ",
			"section.sessions": "セッション",
			"viewOptions.label": "表示オプション",
			"groupBy.label": "グループ化",
			"groupBy.workspace": "ワークスペース",
			"groupBy.workspaceTree": "ワークスペースツリー",
			"groupBy.flat": "1つのリスト",
			"orderBy.label": "並び順",
			"orderBy.manual": "手動",
			"orderBy.updated": "最終更新",
			"filterBy.label": "セッションを絞り込む",
			"viewOptions.hideArchived": "アーカイブを非表示",
			"viewOptions.showArchived": "すべての会話（アーカイブを表示）",
			"viewOptions.onlyArchived": "アーカイブのみ",
			"sessions.expand": "さらに{n}件のセッションを表示",
			"sessions.collapse": "折りたたむ",
			"empty.none": "セッションはまだありません",
			"empty.noneArchived": "アーカイブされたセッションはまだありません",
			"empty.viewOthers": "他のセッションを表示",
			"empty.noMatches": "一致なし",
			"workspace.add": "ワークスペースを追加",
			"search.sessions.aria": "セッションを検索",
			"search.placeholder": "セッション名を検索",
			"search.clear": "検索をクリア",
			"search.results.aria": "検索結果",
			"search.pending": "セッション履歴を検索中…",
			"search.noMatches": "一致するセッションはありません",
			"search.hasMore": "最初の{n}件の結果を表示しています。検索を絞り込んでください。",
			"menu.addWorkspace": "ワークスペースを追加…",
			"picker.loading": "ワークスペースを読み込み中…",
			"conflict.named": "「{name}」という名前のワークスペースは既に存在します。",
			"folderError.title": "フォルダーを開けませんでした",
			"folderError.retry": "選び直す",
			"rename": "名前を変更",
			"rename.workspace.title": "ワークスペース名を変更",
			"rename.session.title": "セッション名を変更",
			"field.workspaceName": "ワークスペース名",
			"field.sessionName": "セッション名",
			"delete.workspace": "ワークスペースを削除",
			"delete.desc": "「{name}」をワークスペース一覧から削除します。フォルダとセッションログは保持されます。このワークスペースのセッションは「未分類」に表示されます。",
			"delete.pending": "ワークスペースを削除中…",
			"menu.fork": "セッションをフォーク",
			"menu.archiveSession": "セッションをアーカイブ",
			"menu.unarchiveSession": "セッションのアーカイブを解除",
			"menu.pinSession": "セッションをピン留め",
			"menu.unpinSession": "セッションのピン留めを解除",
			"menu.sessionId": "セッションIDをコピー",
			"toast.sessionIdCopied": "セッションIDをコピーしました",
			"toast.sessionIdCopyFailed": "コピーに失敗しました。もう一度お試しください。",
			"row.archived": "アーカイブ済み",
			"row.pinned": "ピン留め済み",
			"toast.archivedNotOpenable": "アーカイブ済みセッションは開けません。アーカイブを解除して表示してください。",
			"toast.archived": "セッションをアーカイブしました。",
			"toast.stoppedAndArchived": "セッションを停止してアーカイブしました。",
			"archive.confirm.title": "このセッションを停止してアーカイブしますか？",
			"archive.confirm.desc": "「{title}」には進行中の作業があります。アーカイブするとまず停止されます。セッションは後からサイドバーの「すべての会話（アーカイブを表示）」フィルターで復元できますが、停止された作業は自動的に再開されません。",
			"archive.confirm.activity": "停止される作業",
			"archive.confirm.turn": "進行中のターン",
			"archive.confirm.subagents.one": "実行中のサブエージェント {n} 件: {names}",
			"archive.confirm.subagents.other": "実行中のサブエージェント {n} 件: {names}",
			"archive.confirm.jobs.one": "バックグラウンドジョブ {n} 件: {names}",
			"archive.confirm.jobs.other": "バックグラウンドジョブ {n} 件: {names}",
			"archive.confirm.schedules.one": "スケジュールされたリマインダー {n} 件: {names}",
			"archive.confirm.schedules.other": "スケジュールされたリマインダー {n} 件: {names}",
			"archive.confirm.other.one": "その他の作業 {n} 件（{kind}）",
			"archive.confirm.other.other": "その他の作業 {n} 件（{kind}）",
			"archive.confirm.listSeparator": "、",
			"archive.confirm.action": "停止してアーカイブ",
			"archive.confirm.pending": "停止してアーカイブ中…",
			"toast.archivedUndo": "元に戻す",
			"toast.archivedOr": " または ",
			"toast.archivedFilter": "アーカイブ済みセッションを絞り込む",
			"toast.pinFailed": "ピン留めに失敗しました。後でもう一度お試しください。",
			"toast.unpinFailed": "ピン留めの解除に失敗しました。後でもう一度お試しください。",
			"toast.createFailed": "新しいセッションの作成に失敗しました: {message}",
			"toast.forkRequiresOpen": "ブランチを作成する前に、移行を完了するため元のセッションを開いてください。",
			"toast.openForkSource": "元のセッションを開く",
			"sessions.count.one": "セッション {n} 件",
			"sessions.count.other": "セッション {n} 件",
			"actions.workspace.aria": "{name} のワークスペース操作",
			"actions.session.aria": "{name} のセッション操作",
			"actions.archive": "アーカイブ",
			"actions.unarchive": "アーカイブを解除",
			"actions.pin": "ピン留め",
			"actions.unpin": "ピン留めを解除",
			"actions.newSession": "新しいセッション",
			"actions.newSession.aria": "{name} で新しいセッション",
			"status.running": "実行中",
			"status.subagentsRunning.one": "サブエージェント {n} 件が実行中",
			"status.subagentsRunning.other": "サブエージェント {n} 件が実行中",
			"status.idle": "待機中",
			"status.waitingApproval": "承認待ち",
			"status.planReview": "計画のレビュー待ち",
			"status.waitingAnswer": "回答待ち",
			"status.compact.approval": "承認",
			"status.compact.planReview": "計画レビュー",
			"status.compact.answer": "回答",
			"status.completed": "完了",
			"hover.created": "作成日時 {time}",
			"hover.copied": "コピーしました",
			"date.ymd": "{y}-{m}-{d}",
			"time.now": "今",
			"time.minutes": "{n}分",
			"time.hours": "{n}時間",
			"time.days": "{n}日",
			"time.months": "{n}か月",
			"time.years": "{n}年",
			"time.ago": "{t}前"
		};
		/** Spanish dictionary, checked against the English keys. */
		const es = {
			"defaultWorkspace.failed": "No se puede crear el espacio de trabajo predeterminado. Utilice Elegir espacio de trabajo para seleccionar una carpeta.",
			"draft.workspaceRequired": "Elija un espacio de trabajo primero.",
			"draft.initializationFailed": "No se pudo completar el borrador. Inténtelo de nuevo en breve.",
			"group.ungrouped": "Desagrupados",
			"session.new": "Nueva sesión",
			"session.untitled": "Sin título",
			"shortcut.noSession": "Seleccione una sesión primero",
			"shortcut.noPicker": "Selector de directorio no disponible",
			"shortcut.directoryBusy": "Seleccionar o agregar un espacio de trabajo",
			"shortcut.noCompletedTurn": "Esta sesión no tiene turno completo",
			"shortcut.forkFailed": "No se pudo bifurcar la sesión. Intentar otra vez.",
			"section.workspaces": "Espacios de trabajo",
			"pinned.title": "Fijados",
			"pinned.railOpen": "Mostrar sesiones fijadas",
			"pinned.waiting.approval": "Esperando tu aprobación",
			"pinned.waiting.question": "Esperando tu respuesta",
			"pinned.waiting.plan-review": "Esperando tu revisión del plan",
			"pinned.unpin": "Quitar de fijados",
			"pinned.ungrouped": "Sin grupo",
			"pinned.groups": "Grupos",
			"pinned.noGroups": "Sin grupos: pulsa + para crear uno",
			"pinned.removeFromGroup": "Quitar del grupo",
			"pinned.addGroup": "Nuevo grupo",
			"pinned.groupName": "Nombre del grupo",
			"pinned.confirm": "Confirmar",
			"pinned.removeGroup": "Eliminar grupo",
			"pinned.emptyGroup": "Suelta sesiones aquí",
			"section.sessions": "Sesiones",
			"viewOptions.label": "Ver opciones",
			"groupBy.label": "Agrupar por",
			"groupBy.workspace": "Espacio de trabajo",
			"groupBy.workspaceTree": "Árbol del espacio de trabajo",
			"groupBy.flat": "en una lista",
			"orderBy.label": "Ordenar por",
			"orderBy.manual": "manuales",
			"orderBy.updated": "Última actualización",
			"filterBy.label": "Filtrar sesiones",
			"viewOptions.hideArchived": "Ocultar archivado",
			"viewOptions.showArchived": "Todas las conversaciones (mostrar archivadas)",
			"viewOptions.onlyArchived": "Sólo archivado",
			"sessions.expand": "Mostrar {n} más sesiones",
			"sessions.collapse": "Mostrar menos",
			"empty.none": "Aún no hay sesiones",
			"empty.noneArchived": "Aún no hay sesiones archivadas",
			"empty.viewOthers": "Ver otras sesiones",
			"empty.noMatches": "No hay coincidencias",
			"workspace.add": "Agregar espacio de trabajo",
			"search.sessions.aria": "Buscar sesiones",
			"search.placeholder": "Buscar nombres de sesiones",
			"search.clear": "Borrar búsqueda",
			"search.results.aria": "Resultados de la búsqueda",
			"search.pending": "Buscando el historial de sesiones…",
			"search.noMatches": "No hay sesiones coincidentes",
			"search.hasMore": "Mostrando los primeros resultados de {n}. Limita tu búsqueda.",
			"menu.addWorkspace": "Agregar espacio de trabajo…",
			"picker.loading": "Cargando espacios de trabajo…",
			"conflict.named": "Ya existe un espacio de trabajo denominado \"{name}\".",
			"folderError.title": "No se pudo abrir la carpeta",
			"folderError.retry": "Elige de nuevo",
			"rename": "Cambiar nombre",
			"rename.workspace.title": "Cambiar nombre del espacio de trabajo",
			"rename.session.title": "Cambiar nombre de sesión",
			"field.workspaceName": "Nombre del espacio de trabajo",
			"field.sessionName": "Nombre de la sesión",
			"delete.workspace": "Eliminar espacio de trabajo",
			"delete.desc": "Esto elimina \"{name}\" de la lista de espacios de trabajo. Se conservarán los registros de carpetas y sesiones. Sus sesiones aparecerán en Desagrupadas.",
			"delete.pending": "Eliminando espacio de trabajo…",
			"menu.fork": "Crear una bifurcación de la sesión",
			"menu.archiveSession": "Sesión de archivo",
			"menu.unarchiveSession": "Desarchivar sesión",
			"menu.pinSession": "Fijar sesión",
			"menu.unpinSession": "Desfijar sesión",
			"menu.sessionId": "Copiar ID de sesión",
			"toast.sessionIdCopied": "ID de sesión copiada",
			"toast.sessionIdCopyFailed": "La copia falló. Intentar otra vez.",
			"row.archived": "Archivado",
			"row.pinned": "Fijado",
			"toast.archivedNotOpenable": "Las sesiones archivadas no se pueden abrir. Desarchivarlo para verlo.",
			"toast.archived": "Sesión archivada. tu puedes ",
			"toast.stoppedAndArchived": "Sesión detenida y archivada. tu puedes ",
			"archive.confirm.title": "¿Detener y archivar esta sesión?",
			"archive.confirm.desc": "“{title}” todavía tiene trabajo en progreso. Archivarlo lo detiene primero; puedes restaurar la sesión más tarde desde el filtro “Todas las conversaciones (mostrar archivadas)” en la barra lateral, y el trabajo detenido no se reanudará por sí solo.",
			"archive.confirm.activity": "Trabajo que será detenido",
			"archive.confirm.turn": "El turno en curso",
			"archive.confirm.subagents.one": "{n} ejecutando subagente: {names}",
			"archive.confirm.subagents.other": "{n} ejecutando subagentes: {names}",
			"archive.confirm.jobs.one": "Trabajo en segundo plano {n}: {names}",
			"archive.confirm.jobs.other": "Trabajos en segundo plano {n}: {names}",
			"archive.confirm.schedules.one": "Recordatorio programado {n}: {names}",
			"archive.confirm.schedules.other": "{n} recordatorios programados: {names}",
			"archive.confirm.other.one": "{n} otro elemento de trabajo ({kind})",
			"archive.confirm.other.other": "{n} otros elementos de trabajo ({kind})",
			"archive.confirm.listSeparator": ", ",
			"archive.confirm.action": "Detener y archivar",
			"archive.confirm.pending": "Deteniendo y archivando…",
			"toast.archivedUndo": "deshacer",
			"toast.archivedOr": " o ",
			"toast.archivedFilter": "filtrar sesiones archivadas",
			"toast.pinFailed": "No se pudo fijar. Inténtalo de nuevo más tarde.",
			"toast.unpinFailed": "No se pudo desfijar. Inténtalo de nuevo más tarde.",
			"toast.createFailed": "Nueva sesión falló: {message}",
			"toast.forkRequiresOpen": "Abra la sesión original para completar la migración antes de crear una rama.",
			"toast.openForkSource": "Abrir sesión original",
			"sessions.count.one": "Sesión {n}",
			"sessions.count.other": "Sesiones {n}",
			"actions.workspace.aria": "Acciones del espacio de trabajo para {name}",
			"actions.session.aria": "Acciones de sesión para {name}",
			"actions.archive": "Archivo",
			"actions.unarchive": "Desarchivar",
			"actions.pin": "Fijar",
			"actions.unpin": "Desfijar",
			"actions.newSession": "Nueva sesión",
			"actions.newSession.aria": "Nueva sesión en {name}",
			"status.running": "corriendo",
			"status.subagentsRunning.one": "Subagente {n} ejecutándose",
			"status.subagentsRunning.other": "Subagentes {n} ejecutándose",
			"status.idle": "inactivo",
			"status.waitingApproval": "Esperando aprobación",
			"status.planReview": "Plan pendiente de revisión",
			"status.waitingAnswer": "esperando respuesta",
			"status.compact.approval": "Aprobación",
			"status.compact.planReview": "Revisión del plan",
			"status.compact.answer": "respuesta",
			"status.completed": "Completado",
			"hover.created": "Creado {time}",
			"hover.copied": "Copiado",
			"date.ymd": "{y}-{m}-{d}",
			"time.now": "ahora",
			"time.minutes": "{n}min",
			"time.hours": "{n}h",
			"time.days": "{n}d",
			"time.months": "{n}mo",
			"time.years": "{n}y",
			"time.ago": "Hace {t}"
		};
		/** French dictionary, checked against the English keys. */
		const fr = {
			"defaultWorkspace.failed": "Impossible de créer un espace de travail par défaut. Utilisez Choisir un espace de travail pour sélectionner un dossier.",
			"draft.workspaceRequired": "Choisissez d'abord un espace de travail.",
			"draft.initializationFailed": "Impossible de remplir le projet. Veuillez réessayer sous peu.",
			"group.ungrouped": "Non groupé",
			"session.new": "Nouvelle séance",
			"session.untitled": "Sans titre",
			"shortcut.noSession": "Sélectionnez d'abord une session",
			"shortcut.noPicker": "Sélecteur de répertoire indisponible",
			"shortcut.directoryBusy": "Sélection ou ajout d'un espace de travail",
			"shortcut.noCompletedTurn": "Cette session n'a pas de tour terminé",
			"shortcut.forkFailed": "Impossible de bifurquer la session. Essayer à nouveau.",
			"section.workspaces": "Espaces de travail",
			"pinned.title": "Épinglés",
			"pinned.railOpen": "Afficher les sessions épinglées",
			"pinned.waiting.approval": "En attente de votre approbation",
			"pinned.waiting.question": "En attente de votre réponse",
			"pinned.waiting.plan-review": "En attente de votre relecture",
			"pinned.unpin": "Désépingler",
			"pinned.ungrouped": "Sans groupe",
			"pinned.groups": "Groupes",
			"pinned.noGroups": "Aucun groupe — appuyez sur +",
			"pinned.removeFromGroup": "Retirer du groupe",
			"pinned.addGroup": "Nouveau groupe",
			"pinned.groupName": "Nom du groupe",
			"pinned.confirm": "Confirmer",
			"pinned.removeGroup": "Supprimer le groupe",
			"pinned.emptyGroup": "Déposez des sessions ici",
			"section.sessions": "Séances",
			"viewOptions.label": "Afficher les options",
			"groupBy.label": "Regrouper par",
			"groupBy.workspace": "Espace de travail",
			"groupBy.workspaceTree": "Arborescence de l'espace de travail",
			"groupBy.flat": "Dans une liste",
			"orderBy.label": "Commander par",
			"orderBy.manual": "Manuel",
			"orderBy.updated": "Dernière mise à jour",
			"filterBy.label": "Filtrer les sessions",
			"viewOptions.hideArchived": "Masquer les archives",
			"viewOptions.showArchived": "Toutes les conversations (afficher les archives)",
			"viewOptions.onlyArchived": "Archivé uniquement",
			"sessions.expand": "Afficher {n} plus de sessions",
			"sessions.collapse": "Afficher moins",
			"empty.none": "Aucune séance pour l'instant",
			"empty.noneArchived": "Aucune session archivée pour l'instant",
			"empty.viewOthers": "Voir les autres séances",
			"empty.noMatches": "Aucune correspondance",
			"workspace.add": "Ajouter un espace de travail",
			"search.sessions.aria": "Rechercher des sessions",
			"search.placeholder": "Rechercher des noms de sessions",
			"search.clear": "Effacer la recherche",
			"search.results.aria": "Résultats de la recherche",
			"search.pending": "Recherche dans l'historique des sessions…",
			"search.noMatches": "Aucune session correspondante",
			"search.hasMore": "Affichage des premiers résultats {n}. Affinez votre recherche.",
			"menu.addWorkspace": "Ajouter un espace de travail…",
			"picker.loading": "Chargement des espaces de travail…",
			"conflict.named": "Un espace de travail nommé «\xA0{name}\xA0» existe déjà.",
			"folderError.title": "Impossible d'ouvrir le dossier",
			"folderError.retry": "Choisir à nouveau",
			"rename": "Renommer",
			"rename.workspace.title": "Renommer l'espace de travail",
			"rename.session.title": "Renommer la session",
			"field.workspaceName": "Nom de l'espace de travail",
			"field.sessionName": "Nom de la séance",
			"delete.workspace": "Supprimer l'espace de travail",
			"delete.desc": "Cela supprime «\xA0{name}\xA0» de la liste des espaces de travail. Les journaux de dossiers et de sessions seront conservés. Ses sessions apparaîtront sous Non groupées.",
			"delete.pending": "Suppression de l'espace de travail…",
			"menu.fork": "Créer une branche de la session",
			"menu.archiveSession": "Séance d'archivage",
			"menu.unarchiveSession": "Session de désarchivage",
			"menu.pinSession": "Épingler la session",
			"menu.unpinSession": "Désépingler la session",
			"menu.sessionId": "Copier l'ID de session",
			"toast.sessionIdCopied": "ID de session copié",
			"toast.sessionIdCopyFailed": "La copie a échoué. Essayer à nouveau.",
			"row.archived": "Archivé",
			"row.pinned": "Épinglé",
			"toast.archivedNotOpenable": "Les sessions archivées ne peuvent pas être ouvertes. Désarchivez-le pour le visualiser.",
			"toast.archived": "Séance archivée. Vous pouvez ",
			"toast.stoppedAndArchived": "Session arrêtée et archivée. Vous pouvez ",
			"archive.confirm.title": "Arrêter et archiver cette session\xA0?",
			"archive.confirm.desc": "«\xA0{title}\xA0» a encore des travaux en cours. L'archivage l'arrête en premier\xA0; vous pouvez restaurer la session plus tard à partir du filtre « Toutes les conversations (afficher les archives) » dans la barre latérale, et le travail arrêté ne reprendra pas de lui-même.",
			"archive.confirm.activity": "Travaux qui seront arrêtés",
			"archive.confirm.turn": "Le tour en cours",
			"archive.confirm.subagents.one": "Sous-agent en cours d'exécution {n}\xA0: {names}",
			"archive.confirm.subagents.other": "{n} exécutant des sous-agents\xA0: {names}",
			"archive.confirm.jobs.one": "Travail en arrière-plan {n}\xA0: {names}",
			"archive.confirm.jobs.other": "Travaux en arrière-plan {n}\xA0: {names}",
			"archive.confirm.schedules.one": "Rappel programmé {n}\xA0: {names}",
			"archive.confirm.schedules.other": "Rappels programmés {n}\xA0: {names}",
			"archive.confirm.other.one": "{n} autre élément de travail ({kind})",
			"archive.confirm.other.other": "{n} autres éléments de travail ({kind})",
			"archive.confirm.listSeparator": ", ",
			"archive.confirm.action": "Arrêter et archiver",
			"archive.confirm.pending": "Arrêt et archivage…",
			"toast.archivedUndo": "annuler",
			"toast.archivedOr": " ou ",
			"toast.archivedFilter": "filtrer les sessions archivées",
			"toast.pinFailed": "L’épinglage a échoué. Réessayez plus tard.",
			"toast.unpinFailed": "Impossible de désépingler. Réessayez plus tard.",
			"toast.createFailed": "Échec de la nouvelle session\xA0: {message}",
			"toast.forkRequiresOpen": "Ouvrez la session d'origine pour terminer la migration avant de créer une branche.",
			"toast.openForkSource": "Ouvrir la session originale",
			"sessions.count.one": "Séance {n}",
			"sessions.count.other": "Séances {n}",
			"actions.workspace.aria": "Actions de l'espace de travail pour {name}",
			"actions.session.aria": "Actions de session pour {name}",
			"actions.archive": "Archiver",
			"actions.unarchive": "Désarchiver",
			"actions.pin": "Épingler",
			"actions.unpin": "Désépingler",
			"actions.newSession": "Nouvelle séance",
			"actions.newSession.aria": "Nouvelle séance dans {name}",
			"status.running": "Courir",
			"status.subagentsRunning.one": "Sous-agent {n} en cours d'exécution",
			"status.subagentsRunning.other": "Sous-agents {n} en cours d'exécution",
			"status.idle": "Inactif",
			"status.waitingApproval": "En attente d'approbation",
			"status.planReview": "Plan en attente d'examen",
			"status.waitingAnswer": "En attente de réponse",
			"status.compact.approval": "Approbation",
			"status.compact.planReview": "Révision des plans",
			"status.compact.answer": "Réponse",
			"status.completed": "Terminé",
			"hover.created": "Créé {time}",
			"hover.copied": "Copié",
			"date.ymd": "{y}-{m}-{d}",
			"time.now": "maintenant",
			"time.minutes": "{n}min",
			"time.hours": "{n}h",
			"time.days": "{n}d",
			"time.months": "{n}mo",
			"time.years": "{n}y",
			"time.ago": "Il y a {t}"
		};
		/** German dictionary, checked against the English keys. */
		const de = {
			"defaultWorkspace.failed": "Der Standardarbeitsbereich kann nicht erstellt werden. Verwenden Sie „Arbeitsbereich auswählen“, um einen Ordner auszuwählen.",
			"draft.workspaceRequired": "Wählen Sie zunächst einen Arbeitsbereich.",
			"draft.initializationFailed": "Der Entwurf konnte nicht ausgefüllt werden. Bitte versuchen Sie es in Kürze noch einmal.",
			"group.ungrouped": "Nicht gruppiert",
			"session.new": "Neue Sitzung",
			"session.untitled": "Ohne Titel",
			"shortcut.noSession": "Wählen Sie zunächst eine Sitzung aus",
			"shortcut.noPicker": "Verzeichnisauswahl nicht verfügbar",
			"shortcut.directoryBusy": "Auswählen oder Hinzufügen eines Arbeitsbereichs",
			"shortcut.noCompletedTurn": "Diese Sitzung hat keine abgeschlossene Runde",
			"shortcut.forkFailed": "Die Sitzung konnte nicht aufgeteilt werden. Versuchen Sie es erneut.",
			"section.workspaces": "Arbeitsbereiche",
			"pinned.title": "Angeheftet",
			"pinned.railOpen": "Angeheftete Sitzungen anzeigen",
			"pinned.waiting.approval": "Wartet auf deine Bestätigung",
			"pinned.waiting.question": "Wartet auf deine Antwort",
			"pinned.waiting.plan-review": "Wartet auf deine Planprüfung",
			"pinned.unpin": "Nicht mehr anheften",
			"pinned.ungrouped": "Ohne Gruppe",
			"pinned.groups": "Gruppen",
			"pinned.noGroups": "Noch keine Gruppen – + drücken",
			"pinned.removeFromGroup": "Aus Gruppe entfernen",
			"pinned.addGroup": "Neue Gruppe",
			"pinned.groupName": "Gruppenname",
			"pinned.confirm": "Bestätigen",
			"pinned.removeGroup": "Gruppe löschen",
			"pinned.emptyGroup": "Sitzungen hierher ziehen",
			"section.sessions": "Sitzungen",
			"viewOptions.label": "Optionen anzeigen",
			"groupBy.label": "Gruppieren nach",
			"groupBy.workspace": "WorkSpace",
			"groupBy.workspaceTree": "Arbeitsbereichsbaum",
			"groupBy.flat": "In einer Liste",
			"orderBy.label": "Bestellen nach",
			"orderBy.manual": "Handbuch",
			"orderBy.updated": "Zuletzt aktualisiert",
			"filterBy.label": "Sitzungen filtern",
			"viewOptions.hideArchived": "Archiviert ausblenden",
			"viewOptions.showArchived": "Alle Gespräche (archiviert anzeigen)",
			"viewOptions.onlyArchived": "Nur archiviert",
			"sessions.expand": "Weitere Sitzungen anzeigen {n}",
			"sessions.collapse": "Weniger anzeigen",
			"empty.none": "Noch keine Sitzungen",
			"empty.noneArchived": "Noch keine archivierten Sitzungen",
			"empty.viewOthers": "Andere Sitzungen anzeigen",
			"empty.noMatches": "Keine Übereinstimmungen",
			"workspace.add": "Arbeitsbereich hinzufügen",
			"search.sessions.aria": "Sitzungen suchen",
			"search.placeholder": "Suchen Sie nach Sitzungsnamen",
			"search.clear": "Suche löschen",
			"search.results.aria": "Suchergebnisse",
			"search.pending": "Sitzungsverlauf wird durchsucht…",
			"search.noMatches": "Keine passenden Sitzungen",
			"search.hasMore": "Zeigt die ersten {n}-Ergebnisse. Grenzen Sie Ihre Suche ein.",
			"menu.addWorkspace": "Arbeitsbereich hinzufügen…",
			"picker.loading": "Arbeitsbereiche werden geladen…",
			"conflict.named": "Ein Arbeitsbereich mit dem Namen „{name}“ ist bereits vorhanden.",
			"folderError.title": "Der Ordner konnte nicht geöffnet werden",
			"folderError.retry": "Wählen Sie erneut",
			"rename": "Umbenennen",
			"rename.workspace.title": "Arbeitsbereich umbenennen",
			"rename.session.title": "Sitzung umbenennen",
			"field.workspaceName": "Name des Arbeitsbereichs",
			"field.sessionName": "Sitzungsname",
			"delete.workspace": "Arbeitsbereich löschen",
			"delete.desc": "Dadurch wird „{name}“ aus der Arbeitsbereichsliste entfernt. Die Ordner- und Sitzungsprotokolle werden aufbewahrt. Seine Sitzungen werden unter „Nicht gruppiert“ angezeigt.",
			"delete.pending": "Arbeitsbereich wird gelöscht…",
			"menu.fork": "Sitzung abzweigen",
			"menu.archiveSession": "Archivsitzung",
			"menu.unarchiveSession": "Sitzung dearchivieren",
			"menu.pinSession": "Sitzung anheften",
			"menu.unpinSession": "Sitzung lösen",
			"menu.sessionId": "Sitzungs-ID kopieren",
			"toast.sessionIdCopied": "Sitzungs-ID kopiert",
			"toast.sessionIdCopyFailed": "Der Kopiervorgang ist fehlgeschlagen. Versuchen Sie es erneut.",
			"row.archived": "Archiviert",
			"row.pinned": "Angepinnt",
			"toast.archivedNotOpenable": "Archivierte Sitzungen können nicht geöffnet werden. Entpacken Sie es zur Ansicht.",
			"toast.archived": "Sitzung archiviert. Du kannst ",
			"toast.stoppedAndArchived": "Sitzung gestoppt und archiviert. Du kannst ",
			"archive.confirm.title": "Diese Sitzung stoppen und archivieren?",
			"archive.confirm.desc": "„{title}“ ist noch in Arbeit. Die Archivierung stoppt es zunächst; Sie können die Sitzung später über den Filter „Alle Konversationen (archivierte anzeigen)“ in der Seitenleiste wiederherstellen, und die angehaltene Arbeit wird nicht von alleine fortgesetzt.",
			"archive.confirm.activity": "Arbeiten, die gestoppt werden",
			"archive.confirm.turn": "Die laufende Runde",
			"archive.confirm.subagents.one": "{n}, laufender Subagent: {names}",
			"archive.confirm.subagents.other": "{n}, auf dem Subagenten ausgeführt werden: {names}",
			"archive.confirm.jobs.one": "{n} Hintergrundjob: {names}",
			"archive.confirm.jobs.other": "{n} Hintergrundjobs: {names}",
			"archive.confirm.schedules.one": "{n} geplante Erinnerung: {names}",
			"archive.confirm.schedules.other": "{n} geplante Erinnerungen: {names}",
			"archive.confirm.other.one": "{n} sonstiger Arbeitsgegenstand ({kind})",
			"archive.confirm.other.other": "{n} sonstige Arbeiten ({kind})",
			"archive.confirm.listSeparator": ", ",
			"archive.confirm.action": "Stoppen und archivieren",
			"archive.confirm.pending": "Stoppen und archivieren…",
			"toast.archivedUndo": "rückgängig machen",
			"toast.archivedOr": " oder ",
			"toast.archivedFilter": "Archivierte Sitzungen filtern",
			"toast.pinFailed": "Anheften fehlgeschlagen. Versuchen Sie es später erneut.",
			"toast.unpinFailed": "Lösen fehlgeschlagen. Versuchen Sie es später erneut.",
			"toast.createFailed": "Neue Sitzung fehlgeschlagen: {message}",
			"toast.forkRequiresOpen": "Öffnen Sie die ursprüngliche Sitzung, um die Migration abzuschließen, bevor Sie einen Zweig erstellen.",
			"toast.openForkSource": "Öffnen Sie die ursprüngliche Sitzung",
			"sessions.count.one": "{n}-Sitzung",
			"sessions.count.other": "{n}-Sitzungen",
			"actions.workspace.aria": "Arbeitsbereichsaktionen für {name}",
			"actions.session.aria": "Sitzungsaktionen für {name}",
			"actions.archive": "Archiv",
			"actions.unarchive": "Dearchivieren",
			"actions.pin": "Anheften",
			"actions.unpin": "Lösen",
			"actions.newSession": "Neue Sitzung",
			"actions.newSession.aria": "Neue Sitzung in {name}",
			"status.running": "Laufen",
			"status.subagentsRunning.one": "{n}-Subagent läuft",
			"status.subagentsRunning.other": "{n} Subagenten laufen",
			"status.idle": "Leerlauf",
			"status.waitingApproval": "Warten auf Genehmigung",
			"status.planReview": "Plan wartet auf Überprüfung",
			"status.waitingAnswer": "Warte auf Antwort",
			"status.compact.approval": "Zustimmung",
			"status.compact.planReview": "Planüberprüfung",
			"status.compact.answer": "Antwort",
			"status.completed": "Abgeschlossen",
			"hover.created": "Erstellt {time}",
			"hover.copied": "Kopiert",
			"date.ymd": "{y}-{m}-{d}",
			"time.now": "jetzt",
			"time.minutes": "{n}min",
			"time.hours": "{n}h",
			"time.days": "{n}d",
			"time.months": "{n}mo",
			"time.years": "{n}y",
			"time.ago": "Vor {t}"
		};
		/** Russian dictionary, checked against the English keys. */
		const ru = {
			"defaultWorkspace.failed": "Невозможно создать рабочую область по умолчанию. Используйте «Выбрать рабочее пространство», чтобы выбрать папку.",
			"draft.workspaceRequired": "Сначала выберите рабочее место.",
			"draft.initializationFailed": "Не удалось заполнить черновик. Пожалуйста, повторите попытку в ближайшее время.",
			"group.ungrouped": "Разгруппировано",
			"session.new": "Новая сессия",
			"session.untitled": "Без названия",
			"shortcut.noSession": "Сначала выберите сеанс",
			"shortcut.noPicker": "Выбор каталога недоступен.",
			"shortcut.directoryBusy": "Выбор или добавление рабочего пространства",
			"shortcut.noCompletedTurn": "В этой сессии нет завершенных ходов",
			"shortcut.forkFailed": "Не удалось разветвить сеанс. Попробуйте еще раз.",
			"section.workspaces": "Рабочие пространства",
			"pinned.title": "Закреплённые",
			"pinned.railOpen": "Показать закреплённые сеансы",
			"pinned.waiting.approval": "Ожидает подтверждения",
			"pinned.waiting.question": "Ожидает ответа",
			"pinned.waiting.plan-review": "Ожидает проверки плана",
			"pinned.unpin": "Открепить",
			"pinned.ungrouped": "Без группы",
			"pinned.groups": "Группы",
			"pinned.noGroups": "Групп нет — нажмите +",
			"pinned.removeFromGroup": "Убрать из группы",
			"pinned.addGroup": "Новая группа",
			"pinned.groupName": "Название группы",
			"pinned.confirm": "Подтвердить",
			"pinned.removeGroup": "Удалить группу",
			"pinned.emptyGroup": "Перетащите сессии сюда",
			"section.sessions": "Сессии",
			"viewOptions.label": "Посмотреть варианты",
			"groupBy.label": "Группировать по",
			"groupBy.workspace": "Рабочее пространство",
			"groupBy.workspaceTree": "Дерево рабочей области",
			"groupBy.flat": "В одном списке",
			"orderBy.label": "Заказать по",
			"orderBy.manual": "Руководство",
			"orderBy.updated": "Последнее обновление",
			"filterBy.label": "Фильтровать сеансы",
			"viewOptions.hideArchived": "Скрыть в архиве",
			"viewOptions.showArchived": "Все разговоры (показать в архиве)",
			"viewOptions.onlyArchived": "Только в архиве",
			"sessions.expand": "Показать больше сеансов {n}",
			"sessions.collapse": "Показать меньше",
			"empty.none": "Сеансов пока нет",
			"empty.noneArchived": "Архивированных сессий пока нет",
			"empty.viewOthers": "Посмотреть другие сессии",
			"empty.noMatches": "Нет совпадений",
			"workspace.add": "Добавить рабочую область",
			"search.sessions.aria": "Поиск сеансов",
			"search.placeholder": "Поиск названий сеансов",
			"search.clear": "Очистить поиск",
			"search.results.aria": "Результаты поиска",
			"search.pending": "Поиск истории сеансов…",
			"search.noMatches": "Нет подходящих сеансов",
			"search.hasMore": "Показаны первые результаты {n}. Сузьте область поиска.",
			"menu.addWorkspace": "Добавить рабочее пространство…",
			"picker.loading": "Загрузка рабочих областей…",
			"conflict.named": "Рабочая область с именем «{name}» уже существует.",
			"folderError.title": "Не удалось открыть папку",
			"folderError.retry": "Выбрать еще раз",
			"rename": "Переименовать",
			"rename.workspace.title": "Переименовать рабочую область",
			"rename.session.title": "Переименовать сеанс",
			"field.workspaceName": "Имя рабочей области",
			"field.sessionName": "Имя сеанса",
			"delete.workspace": "Удалить рабочую область",
			"delete.desc": "Это удалит «{name}» из списка рабочей области. Журналы папок и сеансов будут сохранены. Его сеансы появятся в разделе «Разгруппировано».",
			"delete.pending": "Удаление рабочей области…",
			"menu.fork": "Создать ответвление сеанса",
			"menu.archiveSession": "Архив сеанса",
			"menu.unarchiveSession": "Разархивировать сеанс",
			"menu.pinSession": "Закрепить сеанс",
			"menu.unpinSession": "Открепить сеанс",
			"menu.sessionId": "Копировать идентификатор сеанса",
			"toast.sessionIdCopied": "Идентификатор сеанса скопирован.",
			"toast.sessionIdCopyFailed": "Копировать не удалось. Попробуйте еще раз.",
			"row.archived": "В архиве",
			"row.pinned": "Закреплено",
			"toast.archivedNotOpenable": "Архивированные сеансы невозможно открыть. Разархивируйте его для просмотра.",
			"toast.archived": "Сессия заархивирована. Вы можете ",
			"toast.stoppedAndArchived": "Сеанс остановлен и заархивирован. Вы можете ",
			"archive.confirm.title": "Остановить и заархивировать этот сеанс?",
			"archive.confirm.desc": "Над «{title}» все еще ведется работа. Архивирование останавливает его первым; восстановить сессию можно позже из фильтра «Все разговоры (показать в архиве)» в боковой панели, при этом остановленная работа не возобновится сама по себе.",
			"archive.confirm.activity": "Работа, которая будет остановлена",
			"archive.confirm.turn": "Текущий ход",
			"archive.confirm.subagents.one": "{n} работающий субагент: {names}",
			"archive.confirm.subagents.other": "{n} работающие субагенты: {names}",
			"archive.confirm.jobs.one": "{n} фоновое задание: {names}",
			"archive.confirm.jobs.other": "{n} фоновые задания: {names}",
			"archive.confirm.schedules.one": "Запланированное напоминание {n}: {names}",
			"archive.confirm.schedules.other": "Запланированные напоминания {n}: {names}",
			"archive.confirm.other.one": "{n} другой элемент работы ({kind})",
			"archive.confirm.other.other": "{n} прочие работы ({kind})",
			"archive.confirm.listSeparator": ", ",
			"archive.confirm.action": "Остановить и заархивировать",
			"archive.confirm.pending": "Остановка и архивирование…",
			"toast.archivedUndo": "отменить",
			"toast.archivedOr": " или ",
			"toast.archivedFilter": "фильтровать архивированные сеансы",
			"toast.pinFailed": "Не удалось закрепить. Повторите попытку позже.",
			"toast.unpinFailed": "Не удалось открепить. Повторите попытку позже.",
			"toast.createFailed": "Не удалось создать новый сеанс: {message}.",
			"toast.forkRequiresOpen": "Откройте исходный сеанс, чтобы завершить миграцию, прежде чем создавать ветку.",
			"toast.openForkSource": "Открыть исходный сеанс",
			"sessions.count.one": "Сеанс {n}",
			"sessions.count.other": "Сессии {n}",
			"actions.workspace.aria": "Действия рабочей области для {name}",
			"actions.session.aria": "Действия сеанса для {name}",
			"actions.archive": "Архив",
			"actions.unarchive": "Разархивировать",
			"actions.pin": "Закрепить",
			"actions.unpin": "Открепить",
			"actions.newSession": "Новая сессия",
			"actions.newSession.aria": "Новая сессия в {name}",
			"status.running": "Бег",
			"status.subagentsRunning.one": "Субагент {n} работает",
			"status.subagentsRunning.other": "Субагенты {n} работают",
			"status.idle": "Простой",
			"status.waitingApproval": "Ожидание одобрения",
			"status.planReview": "План ожидает рассмотрения",
			"status.waitingAnswer": "Ожидание ответа",
			"status.compact.approval": "Одобрение",
			"status.compact.planReview": "Обзор плана",
			"status.compact.answer": "Ответ",
			"status.completed": "Завершено",
			"hover.created": "Создано {time}",
			"hover.copied": "Скопировано",
			"date.ymd": "{y}-{m}-{d}",
			"time.now": "сейчас",
			"time.minutes": "{n}мин",
			"time.hours": "{n}h",
			"time.days": "{n}d",
			"time.months": "{n}mo",
			"time.years": "{n}y",
			"time.ago": "{t} назад"
		};
		/** Portuguese dictionary, checked against the English keys. */
		const pt = {
			"defaultWorkspace.failed": "Não foi possível criar o espaço de trabalho padrão. Use Escolher espaço de trabalho para selecionar uma pasta.",
			"draft.workspaceRequired": "Escolha um espaço de trabalho primeiro.",
			"draft.initializationFailed": "Não foi possível preencher o rascunho. Por favor, tente novamente em breve.",
			"group.ungrouped": "Desagrupado",
			"session.new": "Nova sessão",
			"session.untitled": "Sem título",
			"shortcut.noSession": "Selecione uma sessão primeiro",
			"shortcut.noPicker": "Seletor de diretório indisponível",
			"shortcut.directoryBusy": "Selecionando ou adicionando um espaço de trabalho",
			"shortcut.noCompletedTurn": "Esta sessão não tem turno concluído",
			"shortcut.forkFailed": "Não foi possível bifurcar a sessão. Tente novamente.",
			"section.workspaces": "Espaços de trabalho",
			"pinned.title": "Fixados",
			"pinned.railOpen": "Mostrar sessões fixadas",
			"pinned.waiting.approval": "Aguardando sua aprovação",
			"pinned.waiting.question": "Aguardando sua resposta",
			"pinned.waiting.plan-review": "Aguardando sua revisão do plano",
			"pinned.unpin": "Desafixar",
			"pinned.ungrouped": "Sem grupo",
			"pinned.groups": "Grupos",
			"pinned.noGroups": "Sem grupos — pressione +",
			"pinned.removeFromGroup": "Remover do grupo",
			"pinned.addGroup": "Novo grupo",
			"pinned.groupName": "Nome do grupo",
			"pinned.confirm": "Confirmar",
			"pinned.removeGroup": "Excluir grupo",
			"pinned.emptyGroup": "Solte sessões aqui",
			"section.sessions": "Sessões",
			"viewOptions.label": "Ver opções",
			"groupBy.label": "Agrupar por",
			"groupBy.workspace": "Espaço de trabalho",
			"groupBy.workspaceTree": "Árvore do espaço de trabalho",
			"groupBy.flat": "Em uma lista",
			"orderBy.label": "Encomendar por",
			"orderBy.manual": "Manuais",
			"orderBy.updated": "Última atualização",
			"filterBy.label": "Filtrar sessões",
			"viewOptions.hideArchived": "Ocultar arquivado",
			"viewOptions.showArchived": "Todas as conversas (mostrar arquivadas)",
			"viewOptions.onlyArchived": "Somente arquivado",
			"sessions.expand": "Mostrar mais {n} sessões",
			"sessions.collapse": "Mostrar menos",
			"empty.none": "Ainda não há sessões",
			"empty.noneArchived": "Ainda não há sessões arquivadas",
			"empty.viewOthers": "Ver outras sessões",
			"empty.noMatches": "Nenhuma correspondência",
			"workspace.add": "Adicionar espaço de trabalho",
			"search.sessions.aria": "Buscar sessões",
			"search.placeholder": "Pesquisar nomes de sessões",
			"search.clear": "Limpar pesquisa",
			"search.results.aria": "Resultados da pesquisa",
			"search.pending": "Pesquisando histórico da sessão…",
			"search.noMatches": "Nenhuma sessão correspondente",
			"search.hasMore": "Mostrando os primeiros {n} resultados. Restrinja sua pesquisa.",
			"menu.addWorkspace": "Adicionar espaço de trabalho…",
			"picker.loading": "Carregando áreas de trabalho…",
			"conflict.named": "Já existe um espaço de trabalho chamado “{name}”.",
			"folderError.title": "Não foi possível abrir a pasta",
			"folderError.retry": "Escolha novamente",
			"rename": "Renomear",
			"rename.workspace.title": "Renomear espaço de trabalho",
			"rename.session.title": "Renomear sessão",
			"field.workspaceName": "Nome do espaço de trabalho",
			"field.sessionName": "Nome da sessão",
			"delete.workspace": "Excluir espaço de trabalho",
			"delete.desc": "Isso remove “{name}” da lista de espaços de trabalho. A pasta e os logs de sessão serão mantidos. Suas sessões aparecerão em Desagrupado.",
			"delete.pending": "Excluindo espaço de trabalho…",
			"menu.fork": "Bifurcar sessão",
			"menu.archiveSession": "Sessão de arquivamento",
			"menu.unarchiveSession": "Desarquivar sessão",
			"menu.pinSession": "Fixar sessão",
			"menu.unpinSession": "Desafixar sessão",
			"menu.sessionId": "Copiar ID da sessão",
			"toast.sessionIdCopied": "ID da sessão copiado",
			"toast.sessionIdCopyFailed": "Falha na cópia. Tente novamente.",
			"row.archived": "Arquivado",
			"row.pinned": "Fixado",
			"toast.archivedNotOpenable": "As sessões arquivadas não podem ser abertas. Desarquive-o para visualizar.",
			"toast.archived": "Sessão arquivada. Você pode ",
			"toast.stoppedAndArchived": "Sessão interrompida e arquivada. Você pode ",
			"archive.confirm.title": "Parar e arquivar esta sessão?",
			"archive.confirm.desc": "“{title}” ainda tem trabalho em andamento. O arquivamento interrompe primeiro; você pode restaurar a sessão posteriormente a partir do filtro “Todas as conversas (mostrar arquivadas)” na barra lateral, e o trabalho interrompido não será retomado por conta própria.",
			"archive.confirm.activity": "Obra que será interrompida",
			"archive.confirm.turn": "O turno em andamento",
			"archive.confirm.subagents.one": "{n} subagente em execução: {names}",
			"archive.confirm.subagents.other": "{n} executando subagentes: {names}",
			"archive.confirm.jobs.one": "{n} trabalho em segundo plano: {names}",
			"archive.confirm.jobs.other": "{n} trabalhos em segundo plano: {names}",
			"archive.confirm.schedules.one": "{n} lembrete programado: {names}",
			"archive.confirm.schedules.other": "{n} lembretes programados: {names}",
			"archive.confirm.other.one": "{n} outro item de trabalho ({kind})",
			"archive.confirm.other.other": "{n} outros itens de trabalho ({kind})",
			"archive.confirm.listSeparator": ", ",
			"archive.confirm.action": "Pare e arquive",
			"archive.confirm.pending": "Parando e arquivando…",
			"toast.archivedUndo": "desfazer",
			"toast.archivedOr": " ou ",
			"toast.archivedFilter": "filtrar sessões arquivadas",
			"toast.pinFailed": "Não foi possível fixar. Tente novamente mais tarde.",
			"toast.unpinFailed": "Não foi possível desafixar. Tente novamente mais tarde.",
			"toast.createFailed": "Falha na nova sessão: {message}",
			"toast.forkRequiresOpen": "Abra a sessão original para concluir a migração antes de criar uma ramificação.",
			"toast.openForkSource": "Abrir sessão original",
			"sessions.count.one": "{n} sessão",
			"sessions.count.other": "{n} sessões",
			"actions.workspace.aria": "Ações do espaço de trabalho para {name}",
			"actions.session.aria": "Ações de sessão para {name}",
			"actions.archive": "Arquivo",
			"actions.unarchive": "Desarquivar",
			"actions.pin": "Fixar",
			"actions.unpin": "Desafixar",
			"actions.newSession": "Nova sessão",
			"actions.newSession.aria": "Nova sessão em {name}",
			"status.running": "Correndo",
			"status.subagentsRunning.one": "{n} subagente em execução",
			"status.subagentsRunning.other": "{n} subagentes em execução",
			"status.idle": "Inativo",
			"status.waitingApproval": "Aguardando aprovação",
			"status.planReview": "Plano aguardando revisão",
			"status.waitingAnswer": "Esperando por resposta",
			"status.compact.approval": "Aprovação",
			"status.compact.planReview": "Revisão do plano",
			"status.compact.answer": "Resposta",
			"status.completed": "Concluído",
			"hover.created": "Criado {time}",
			"hover.copied": "Copiado",
			"date.ymd": "{y}-{m}-{d}",
			"time.now": "agora",
			"time.minutes": "{n}min",
			"time.hours": "{n}h",
			"time.days": "{n}d",
			"time.months": "{n} mês",
			"time.years": "{n}s",
			"time.ago": "{t} atrás"
		};
		//#endregion
		//#region lib/types/client/index.js
		/** Dictionary namespace owned by this plugin. */
		const NS = "workspace";
		/**
		* Required services (cordis fiber inject). The target slots are declared by
		* the ui-sidebar / ui-conversation applies, whose activation order relative
		* to this one is NOT constrained: dsh.client.inject edges are informational
		* (loading/prefetch metadata, never apply sequencing) and neither owner
		* provides a waitable service. apply therefore depends on each slot
		* declaration through `slots.inject()` instead of assuming order.
		*/
		const inject = [
			"contextMenus",
			"slots",
			"sessions",
			"workspaces",
			"locale",
			"remote",
			"remote.directoryPicker",
			"layout",
			"shortcuts",
			"remoteAccess"
		];
		/**
		* Register the browser and picker once their slot declarations are on the
		* ledger. Inject factories return plain callbacks; data reads use the
		* framework's global hooks.
		* @param ctx - client root context.
		*/
		/**
		* Route the board layout through the Host so every device shares it.
		*
		* The pin set is Host-owned, but the grouping built on top of it used to
		* live only in this browser's localStorage: a phone therefore rendered one
		* "ungrouped" bucket where the desktop had several groups. The layout now
		* has one Host record, read once at startup and replaced after each change.
		*
		* Failure is non-fatal by design. If the route is absent (an older Host) or
		* a save fails, the board keeps working from the local store, which is what
		* this bundle did before the record existed.
		*/
		const PINBOARD_LAYOUT_ROUTE = "/api/pinned-sessions/layout";
		/** Layout keys this bundle owns; every one of them belongs in the record. */
		const PINBOARD_LAYOUT_KEYS = ["pinboardOrder", "pinboardGroups", "pinboardGroupMembers", "pinboardSlotMemory", "looseCollapsed"];
		/** Actions that mutate the persisted layout rather than transient view state. */
		const PINBOARD_LAYOUT_ACTIONS = new Set([
			"setPinboardOrder",
			"movePinnedSession",
			"addPinboardGroup",
			"renamePinboardGroup",
			"removePinboardGroup",
			"togglePinboardGroup",
			"toggleLooseCollapsed",
			"setPinboardGroupOf",
			"movePinnedWithinGroup",
			"forgetPinnedSession",
			"replacePinboardLayout",
		]);
		/**
		* Install the Host-backed layout: load once, then push after each change.
		* @param ctx - client root context.
		* @param instance - the shared workspace view instance whose actions mutate layout.
		* @returns the release callback for the installed effects.
		*/
		/**
		* Drop layout references that can no longer render.
		*
		* A record collects these for two reasons. Unpinning used to leave the id in
		* `pinboardGroupMembers` (the board only skipped it at render time), and a
		* sealed conversation keeps its retired volume id in the slot. The retired
		* ids are still meaningful: `previousVolumes` redirects them onto the live
		* volume so the row keeps the position the reader chose. So the prune keeps
		* an id when it is pinned *or* some pinned Session claims it as an ancestor,
		* and removes everything else — including duplicates, which made `grouped`
		* render the same row twice and drop the second copy.
		*
		* Pure by design: it returns the same object when nothing changed, so the
		* caller can skip a Host write.
		* @param state - layout fields to prune.
		* @param pinnedSessionIds - the live pin set.
		* @param byId - every Session summary, for ancestor lookups.
		* @param archived - the archived id set.
		* @returns the pruned layout, or the input when it was already clean.
		*/
		function prunePinboardLayout(state, pinnedSessionIds, byId, archived) {
			const pinned = new Set(pinnedSessionIds);
			const ancestors = new Set();
			for (const sessionId of pinnedSessionIds) {
				for (const volume of previousVolumes(sessionId, byId, archived)) ancestors.add(volume.id);
			}
			const keep = (id) => pinned.has(id) || ancestors.has(id);
			let changed = false;
			const dedupe = (ids) => {
				const seen = new Set();
				const out = [];
				for (const id of ids) {
					if (seen.has(id) || !keep(id)) continue;
					seen.add(id);
					out.push(id);
				}
				return out;
			};
			const order = Array.isArray(state.pinboardOrder) ? state.pinboardOrder : [];
			const nextOrder = dedupe(order);
			if (nextOrder.length !== order.length) changed = true;
			const currentMembers = state.pinboardGroupMembers ?? {};
			const nextMembers = {};
			for (const [key, ids] of Object.entries(currentMembers)) {
				if (!Array.isArray(ids)) continue;
				const kept = dedupe(ids);
				if (kept.length !== ids.length) changed = true;
				if (kept.length > 0) nextMembers[key] = kept;
				else if (ids.length > 0) changed = true;
			}
			/* Slot memory is only touched when the caller supplied it: it records where a
			   row left from, and a caller that does not read it must not silently reset it. */
			let nextSlots = state.pinboardSlotMemory;
			if (state.pinboardSlotMemory !== void 0) {
				nextSlots = {};
				for (const [id, slot] of Object.entries(state.pinboardSlotMemory ?? {})) {
					if (!keep(id)) {
						changed = true;
						continue;
					}
					nextSlots[id] = slot;
				}
			}
			if (!changed) return state;
			return {
				...state,
				pinboardOrder: nextOrder,
				pinboardGroupMembers: nextMembers,
				...state.pinboardSlotMemory === void 0 ? {} : { pinboardSlotMemory: nextSlots }
			};
		}
		function installPinboardLayoutSync(ctx, instance, setLayoutReady) {
			const pick = (state) => {
				const out = {};
				for (const key of PINBOARD_LAYOUT_KEYS) {
					if (state[key] !== void 0) out[key] = state[key];
				}
				return out;
			};
			let sending = false;
			let queued = false;
			let disposed = false;
			let loaded = false;
			const push = () => {
				/* Until the Host record has been read once, this browser only knows its
				   own localStorage copy. Pushing then would overwrite a newer Host
				   layout (another device, or a seal migration) with stale data — the
				   exact race that scrambled positions during restarts. */
				if (disposed || !loaded) return;
				if (sending) {
					/* One in-flight save at a time: a burst of drags must not race
					   renames on the Host, and the last state wins. */
					queued = true;
					return;
				}
				sending = true;
				const body = JSON.stringify(pick(instance.getSnapshot()));
				void fetch(PINBOARD_LAYOUT_ROUTE, {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					credentials: "same-origin",
					body
				}).catch(() => void 0).finally(() => {
					sending = false;
					if (queued) {
						queued = false;
						push();
					}
				});
			};
			/* Wrap the layout actions so every mutation reaches the Host. Wrapping the
			   action table (not the store) keeps the store's own persistence and the
			   actions' draft-tolerance intact. */
			const original = instance.actions;
			const wrapped = { ...original };
			for (const key of PINBOARD_LAYOUT_ACTIONS) {
				const fn = original[key];
				if (typeof fn !== "function") continue;
				wrapped[key] = (...args) => {
					const result = fn(...args);
					push();
					return result;
				};
			}
			instance.actions = wrapped;
			let retryTimer;
			let waitResolve;
			const waitBeforeRetry = (attempt) => new Promise((resolve) => {
				waitResolve = resolve;
				retryTimer = setTimeout(resolve, Math.min(500 * (2 ** attempt), 10000));
			});
			const adopt = (layout) => {
				const current = instance.getSnapshot();
				/* An empty Host record is a first run, not a deletion. Adopting it
				   verbatim would wipe the groups this browser already has, which is
				   the one irreversible outcome here — so a record with no groups and
				   no members is treated as "nothing to adopt" and the local layout
				   is *uploaded* instead, seeding the shared record from the device
				   that actually had the groups. This branch only runs after a
				   successful GET, so a failed or slow read can no longer seed the
				   Host with stale local data. */
				/* These must match the record's own field names. Reading `groups` /
				   `members` here made every record look empty, so a device with any
				   local groups always took the "seed the Host" branch and pushed its
				   own layout instead of adopting the shared one. */
				const hostGroups = Array.isArray(layout.pinboardGroups) ? layout.pinboardGroups : [];
				const hostMembers = layout.pinboardGroupMembers !== null && typeof layout.pinboardGroupMembers === "object" ? layout.pinboardGroupMembers : {};
				const hostEmpty = hostGroups.length === 0 && Object.keys(hostMembers).length === 0;
				const localGroups = Array.isArray(current.pinboardGroups) ? current.pinboardGroups : [];
				const localMembers = current.pinboardGroupMembers ?? {};
				const localHasWork = localGroups.length > 0 || Object.keys(localMembers).length > 0;
				loaded = true;
				if (hostEmpty && localHasWork) {
					/* Seed the Host from this browser; keep what the board already shows. */
					setLayoutReady();
					push();
					return;
				}
				const next = { ...current };
				let changed = false;
				for (const key of PINBOARD_LAYOUT_KEYS) {
					const incoming = layout[key];
					if (incoming === void 0) continue;
					next[key] = incoming;
					changed = true;
				}
				if (changed) {
					/* The instance has no public `set`: replay through the store the
					   factory exposes, which is the same object the actions mutate. */
					instance.store.set(next);
				}
				setLayoutReady();
			};
			const load = async () => {
				let attempt = 0;
				while (!disposed) {
					try {
						const response = await fetch(PINBOARD_LAYOUT_ROUTE, { credentials: "same-origin" });
						if (!response.ok) throw new Error(`pinned-sessions: layout read failed (${response.status})`);
						const layout = await response.json();
						if (disposed) return;
						if (layout === null || typeof layout !== "object" || Array.isArray(layout)) throw new Error("pinned-sessions: invalid layout record");
						adopt(layout);
						return;
					} catch {
						/* A restart drops or refuses the read; retry until the Host answers
						   so the board eventually adopts the shared record instead of
						   falling back to the browser's stale copy. */
						if (disposed) return;
						await waitBeforeRetry(attempt);
						attempt += 1;
					}
				}
			};
			void load();
			return () => {
				disposed = true;
				if (retryTimer !== void 0) clearTimeout(retryTimer);
				if (waitResolve !== void 0) waitResolve();
				instance.actions = original;
			};
		}
		/**
		* @param ctx - client root context.
		*/
		function apply(ctx) {
			const sessions = ctx.get("sessions");
			const workspaces = ctx.get("workspaces");
			const viewHandle = createWorkspaceViewStore();
			const viewInstance = viewHandle.create();
			const layoutReady = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)(false);
			ctx.effect(() => {
				layoutReady.set(false);
				return installPinboardLayoutSync(ctx, viewInstance, () => layoutReady.set(true));
			}, "pinned-sessions: shared board layout");
			const viewStore = {
				...viewHandle,
				create: () => viewInstance
			};
			const rowToast = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)(null);
			let toastSeq = 0;
			const notify = (toast) => {
				rowToast.set({
					...toast,
					seq: ++toastSeq
				});
			};
			const uiWorkspace = new UiWorkspaceService(ctx, ctx.remote.directoryPicker, workspaces, sessions, viewInstance.actions, notify);
			ctx.slots.provideRoot({
				hooks: { workspaces: workspaces.list },
				keyedHooks: { workspaceAccess: (workspaceId, action) => action === void 0 ? void 0 : ctx.remoteAccess.source("workspace", workspaceId, action) }
			});
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en,
				ja,
				es,
				fr,
				de,
				ru,
				pt
			}), "ui-workspace: dictionaries");
			const shortcutControls = createWorkspaceShortcutControls();
			const searchSessions = async (query, signal) => {
				const result = await sessions.search(query, signal);
				if (!result.ok) throw new Error(result.error.message);
				return result.value;
			};
			const flowSource = (hole) => ({
				getSnapshot: () => ctx.slots.entries(hole).length > 0,
				subscribe: (listener) => ctx.slots.subscribe(hole, listener)
			});
			const browserFlowSource = flowSource("sidebar.workspaces.directoryFlow");
			const hostInfo = {
				getSnapshot: () => ctx.remote.$host,
				subscribe: (listener) => ctx.on("connection/reset", listener)
			};
			const pickerFlowSource = flowSource("conversation.hero.workspace.directoryFlow");
			const openSession = (sessionId) => {
				uiWorkspace.openSession(sessionId);
			};
			const pinnedSet = derive(workspaces.list, (snapshot) => new Set(snapshot.pinnedSessionIds));
			const archivedSet = derive(workspaces.list, (snapshot) => new Set(snapshot.archivedSessionIds));
			const renameRequest = derive(shortcutControls.state, (state) => state.renameTarget);
			const archiveRequest = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)(null);
			const requestSessionRename = shortcutControls.rename;
			const unarchiveSession = (sessionId) => {
				uiWorkspace.unarchiveSession(sessionId).catch((reason) => {
					console.warn("session unarchive rejected:", reason);
				});
			};
			const renameSession = async (sessionId, title) => {
				const result = await sessions.using(sessionId, { source: "workspaceOperation" }, (reference) => reference.binding.session.rename(title));
				if (!result.ok) throw new Error(result.error.message);
			};
			const pinInjected = () => ({
				hooks: {
					pinned: pinnedSet,
					archived: archivedSet
				},
				pinSession: (sessionId) => {
					uiWorkspace.pinSession(sessionId).catch(() => {
						notify({ kind: "pinFailed" });
					});
				},
				unpinSession: (sessionId) => {
					uiWorkspace.unpinSession(sessionId).catch(() => {
						notify({ kind: "unpinFailed" });
					});
				}
			});
			const archiveInjected = () => ({
				hooks: { archived: archivedSet },
				archiveSession: (sessionId) => {
					uiWorkspace.archiveSession(sessionId).then(() => {
						notify({
							kind: "archived",
							sessionId
						});
					}).catch((reason) => {
						const activity = activeSessionRefusal(reason);
						if (activity === void 0) {
							console.warn("session archive rejected:", reason);
							return;
						}
						const displayTitle = sessions.list.getSnapshot().byId[sessionId]?.displayTitle ?? sessionId;
						archiveRequest.set({
							sessionId,
							displayTitle,
							activity
						});
					});
				},
				unarchiveSession
			});
			installWorkspaceShortcuts(ctx, uiWorkspace, shortcutControls, archiveInjected().archiveSession, (reason) => {
				notify({
					kind: "shortcutForkFailed",
					reason
				});
			});
			const archiveConfirmInjected = () => ({
				hooks: { archiveRequest },
				settleSessionArchive: () => {
					archiveRequest.set(null);
				},
				stopAndArchiveSession: async (sessionId) => {
					await uiWorkspace.archiveSession(sessionId, { stopActivity: true });
					notify({
						kind: "stoppedAndArchived",
						sessionId
					});
				}
			});
			const forkInjected = () => ({ forkSession: (sessionId) => {
				uiWorkspace.forkSession(sessionId, (childId) => {
					ctx.get("productAnalytics")?.track("branch_session_click", {
						session_id: childId,
						parent_session_id: sessionId,
						click_position: "sidebar"
					});
				}, { allowMigration: false }).catch((error) => {
					if (error instanceof Error && error.name === "SessionForkError" && error.rpcError.code === "session/migration-required") notify({
						kind: "forkRequiresOpen",
						sessionId
					});
				});
			} });
			const sessionIdInjected = () => ({ copySessionId: async (sessionId) => {
				notify({ kind: await (0, _deepseek_ai_dsh_client_ui_primitives.writeClipboard)(sessionId) ? "sessionIdCopied" : "sessionIdCopyFailed" });
			} });
			const renameInjected = () => ({ requestSessionRename });
			const renameDialogInjected = () => ({
				hooks: { renameRequest },
				settleSessionRename: shortcutControls.closeRename,
				renameSession
			});
			registerToasts(ctx, viewStore, {
				undoArchive: unarchiveSession,
				showArchived: () => {
					viewInstance.actions.setArchivedFilter("show");
				},
				openForkSource: (sessionId) => {
					if (workspaces.list.getSnapshot().archivedSessionIds.includes(sessionId)) {
						notify({ kind: "archivedNotOpenable" });
						return;
					}
					openSession(sessionId);
				}
			});
			const rowToastInjected = () => ({
				hooks: { toast: rowToast },
				dismissToast: () => {
					rowToast.set(null);
				}
			});
			const workspaceActionRequest = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)(null);
			const requestWorkspaceAction = (workspaceId, displayTitle, action) => {
				const workspace = workspaces.list.getSnapshot().items.find((row) => row.workspaceId === workspaceId);
				if (workspace === void 0 || !ctx.remoteAccess.source("workspace", workspaceId, `workspace/${action}`).getSnapshot()) return;
				workspaceActionRequest.set({
					action,
					workspaceId,
					displayTitle,
					storedTitle: workspace.title
				});
			};
			ctx.slots.inject("contextMenu.icon", function* () {
				for (const [key, Icon] of Object.entries({
					"workspace.rename": _deepseek_ai_dsh_client_ui_primitives.IconEditOutlineRegular,
					"workspace.delete": _deepseek_ai_dsh_client_ui_primitives.IconTrashOutlineRegular,
					"workspace.pin": _deepseek_ai_dsh_client_ui_primitives.IconPinOutlineRegular,
					"workspace.unpin": _deepseek_ai_dsh_client_ui_primitives.IconPinFillRegular,
					"workspace.archive": _deepseek_ai_dsh_client_ui_primitives.IconArchiveOutlineRegular,
					"workspace.unarchive": _deepseek_ai_dsh_client_ui_primitives.IconUnarchiveOutlineRegular,
					"workspace.fork": _deepseek_ai_dsh_client_ui_primitives.IconBranchOutlineRegular,
					"workspace.copy": _deepseek_ai_dsh_client_ui_primitives.IconCopyOutlineRegular
				})) yield ctx.slots.register({
					name: "contextMenu.icon",
					key
				}, Icon);
			});
			ctx.effect(() => ctx.contextMenus.register({
				id: "workspace.rename",
				target: "workspace",
				order: 100,
				resolve: ({ workspaceId, displayTitle }) => ctx.remoteAccess.source("workspace", workspaceId, "workspace/rename").getSnapshot() ? [{
					id: "rename",
					label: ctx.locale.bind(NS)("rename"),
					icon: { key: "workspace.rename" },
					run: () => {
						requestWorkspaceAction(workspaceId, displayTitle, "rename");
					}
				}] : []
			}), "workspace: rename menu action");
			ctx.effect(() => ctx.contextMenus.register({
				id: "workspace.delete",
				target: "workspace",
				order: 300,
				resolve: ({ workspaceId, displayTitle }) => ctx.remoteAccess.source("workspace", workspaceId, "workspace/delete").getSnapshot() ? [{
					id: "delete",
					label: ctx.locale.bind(NS)("delete.workspace"),
					icon: { key: "workspace.delete" },
					danger: true,
					separatorBefore: true,
					run: () => {
						requestWorkspaceAction(workspaceId, displayTitle, "delete");
					}
				}] : []
			}), "workspace: delete menu action");
			const browserInjected = () => ({
				openWorkspaceMenu: (workspaceId, path, displayTitle, point, mode) => {
					const target = ctx.contextMenus.active.getSnapshot();
					if (mode === "toggle" && target?.kind === "workspace" && target.value.workspaceId === workspaceId) ctx.contextMenus.close();
					else ctx.contextMenus.open({
						kind: "workspace",
						value: {
							workspaceId,
							path,
							displayTitle
						}
					}, point);
				},
				settleWorkspaceAction: () => {
					workspaceActionRequest.set(null);
				},
				openSessionMenu: (sessionId, displayTitle, point, mode) => {
					const target = ctx.contextMenus.active.getSnapshot();
					if (mode === "toggle" && target?.kind === "session" && target.value.sessionId === sessionId) ctx.contextMenus.close();
					else ctx.contextMenus.open({
						kind: "session",
						value: {
							sessionId,
							displayTitle
						}
					}, point);
				},
				startSession: (workspaceId, options) => {
					uiWorkspace.startSession(workspaceId, options);
				},
				/**
				* Pin a Session from the board.
				*
				* Grouping a row that is not pinned yet has to pin it: the board renders
				* only pinned Sessions, so a grouped-but-unpinned row would hold a slot
				* in the layout that nothing ever draws. Dropping a Workspace-list row
				* onto a group is therefore a pin plus a grouping.
				* @param sessionId - Session to pin.
				* @returns the pin request.
				*/
				pin: (sessionId) => uiWorkspace.pinSession(sessionId),
				/** Unpin from the board's own rows; the Host pin set stays authoritative.
				    Routed through the service (not `ctx.workspaces` directly) so the
				    layout reference is dropped in the same step: calling the Host alone
				    left the id in `pinboardGroupMembers`, where no row could ever render
				    it and a later seal made several retired ids collide on one slot. */
				unpin: (sessionId) => uiWorkspace.unpinSession(sessionId),
				open: openSession,
				searchSessions,
				searchResultLimit: sessions.searchResultLimit,
				requestSessionRename,
				notifyArchivedNotOpenable: () => {
					notify({ kind: "archivedNotOpenable" });
				},
				renameWorkspace: async (workspaceId, title) => {
					await workspaces.rename(workspaceId, title);
				},
				deleteWorkspace: async (workspaceId) => {
					await workspaces.delete(workspaceId);
				},
				insertWorkspaceBefore: async (workspaceId, beforeWorkspaceId) => {
					await workspaces.insertBefore(workspaceId, beforeWorkspaceId);
				},
				unarchiveSession: async (sessionId) => {
					await uiWorkspace.unarchiveSession(sessionId);
				},
				createWorkspace: (input) => workspaces.create(input),
				requestSearch: shortcutControls.search,
				requestAddWorkspace: shortcutControls.add,
				closeAddWorkspace: shortcutControls.closeAdd,
				setDirectoryBusy: shortcutControls.directoryBusy,
				hooks: {
					workspaceActionRequest,
					contextMenuTarget: ctx.contextMenus.active,
					directoryFlow: browserFlowSource,
					hostInfo,
					workspaceShortcuts: shortcutControls.state,
					shortcuts: ctx.shortcuts.catalog,
					pinboardLayoutReady: layoutReady
				}
			});
			const pickerInjected = () => ({
				createWorkspace: (input) => workspaces.create(input),
				hooks: { directoryFlow: pickerFlowSource }
			});
			ctx.slots.inject("sidebar.workspaces", () => ctx.slots.register({
				name: "sidebar.workspaces",
				children: {
					"sidebar.workspaces.directoryFlow": {
						kind: "single",
						scope: "root"
					},
					"sidebar.workspaces.session.row.action": {
						kind: "list",
						scope: "root"
					},
					"sidebar.session.row.leading": {
						kind: "list",
						scope: "root",
						inline: true
					},
					"sidebar.session.row.trailing": {
						kind: "list",
						scope: "root",
						inline: true
					},
					"sidebar.session.row.hover": {
						kind: "list",
						scope: "root"
					}
				},
				store: viewStore,
				inject: browserInjected,
				locale: NS
			}, WorkspaceBrowser));
			ctx.slots.inject("contextMenu.content", () => ctx.slots.register({
				name: "contextMenu.content",
				key: "session",
				children: { "sidebar.workspaces.session.menu.item": {
					kind: "list",
					scope: "root",
					inject: { hooks: {
						menuOpenState: menuOpenStateFactory,
						shortcuts: ctx.shortcuts.catalog
					} }
				} }
			}, SessionMenu));
			registerSessionMenus(ctx, {
				...pinInjected(),
				...archiveInjected(),
				...renameInjected(),
				...forkInjected(),
				...sessionIdInjected()
			});
			ctx.slots.inject("sidebar.workspaces.session.row.action", function* () {
				yield ctx.slots.register({
					name: "sidebar.workspaces.session.row.action",
					id: "archive",
					order: 100,
					locale: NS,
					inject: archiveInjected
				}, ArchiveSessionRowButton);
				yield ctx.slots.register({
					name: "sidebar.workspaces.session.row.action",
					id: "pin",
					order: 200,
					locale: NS,
					inject: pinInjected
				}, PinSessionRowButton);
			});
			ctx.slots.inject("shell.overlay", function* () {
				yield ctx.slots.register({
					name: "shell.overlay",
					id: "workspace.session-rename",
					locale: NS,
					inject: renameDialogInjected
				}, SessionRenameDialog);
				yield ctx.slots.register({
					name: "shell.overlay",
					id: "workspace.session-archive",
					locale: NS,
					inject: archiveConfirmInjected
				}, SessionArchiveConfirmDialog);
				yield ctx.slots.register({
					name: "shell.overlay",
					id: "workspace.row-toast",
					inject: rowToastInjected,
					children: { "workspace.toast": {
						kind: "keyed",
						scope: "root"
					} }
				}, RowActionToast);
			});
			ctx.slots.inject("conversation.hero.workspace", () => ctx.slots.register({
				name: "conversation.hero.workspace",
				children: { "conversation.hero.workspace.directoryFlow": {
					kind: "single",
					scope: "root"
				} },
				inject: pickerInjected,
				locale: NS
			}, WorkspacePicker));
		}
		/**
		* The activity a Host `workspace/session-active` refusal reported, or nothing
		* for any other failure. The class identity check goes by name: client plugin
		* bundles do not share error-class identity.
		*/
		function activeSessionRefusal(reason) {
			if (!(reason instanceof Error) || reason.name !== "WorkspaceArchiveError") return void 0;
			const { rpcError } = reason;
			return rpcError.code === "workspace/session-active" ? rpcError.details.activity : void 0;
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map