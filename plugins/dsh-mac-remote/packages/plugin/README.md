# @yf-river/dsh-mac-remote

Use the native DSH Desktop app as the UI while sessions, sidebar, workspaces, PTC and models stay on a server Host, and let sessions on that Host call the Mac's Computer Use.

- **Remote Host mode**: a server (`role: host`) listens on a LAN address; the Mac (`role: client`) switches its local Host RPC gateway to that server. The listener is off by default. Initial pairing uses a shared token and Noise IK; traffic after the handshake is encrypted.
- **One-step pairing**: the server panel generates a pairing code; the Mac pastes it once (or runs `dsh-mac-remote join <code>`). The plugin writes the client configuration, saves the Host token and fingerprint, creates the `cua-mcp` profile and locates the local `dsh` executable.
- **Computer Use channel**: the Mac hosts the bundled stdio-to-HTTP gateway and one SSH tunnel carrying both `-L` (LAN) and `-R` (CUA) forwards, with health checks and reconnects. The server registers `mac_cua` as a streamable-http MCP client, so sessions get `mcp__mac_cua__*` tools.
- **Same UI as the Web**: connecting to a saved Host enters remote mode immediately; DSH itself restores the last session and most recent workspace.

See the Mac checklist in [docs/computer-use.md](../../docs/computer-use.md).

MIT. Forked from [cjb1234567/dsh-desktop-remote](https://github.com/cjb1234567/dsh-desktop-remote); package renamed to `@yf-river/dsh-mac-remote`.
