# Version Lens Extension for Zed Editor

A Zed extension that shows version information for package dependencies in your project files, replicating the functionality of the popular VS Code Version Lens extension.

## Features

- **Package Version Display**: Shows current version information for dependencies in package files
- **Multi-Language Support**: Supports npm (package.json), Cargo (Cargo.toml), Composer (composer.json), Maven (pom.xml), and Python (pyproject.toml, requirements.txt)
- **Automatic Detection**: Automatically detects package files when you open them
- **Configurable**: Customize which features are enabled

## Supported Package Managers

| Language | File | Package Manager |
|----------|------|----------------|
| JavaScript/TypeScript | package.json | npm |
| Rust | Cargo.toml | Cargo/crates.io |
| PHP | composer.json | Composer/Packagist |
| Java | pom.xml | Maven |
| Python | pyproject.toml, requirements.txt | pip/PyPI |

## Installation

### From Zed Extensions (Coming Soon)
1. Open Zed
2. Open the command palette (`Cmd+Shift+P` on macOS, `Ctrl+Shift+P` on Linux/Windows)
3. Search for "Extensions"
4. Search for "Version Lens" and install

### Development Installation
1. Clone this repository:
   ```bash
   git clone https://github.com/bduff9/zed-version-lens.git
   cd zed-version-lens
   ```
2. Build the extension:
   ```bash
   cargo build --target wasm32-wasip1
   ```
3. In Zed, open the extensions view and click "Install Dev Extension"
4. Select the `zed-version-lens` directory

## Configuration

The extension can be configured in your Zed settings:

```json
{
  "versionLens": {
    "enabled": true,
    "showOnStartup": true,
    "includePrerelease": false,
    "cacheTime": 300
  }
}
```

### Configuration Options

- **enabled**: Enable/disable the extension (default: true)
- **showOnStartup**: Show version information when opening package files (default: true)
- **includePrerelease**: Include pre-release versions in checks (default: false)
- **cacheTime**: How long to cache version information in seconds (default: 300)

## How It Works

1. **File Detection**: When you open a supported package file, the extension automatically detects it
2. **Language Server**: A custom Node.js-based language server provides LSP diagnostics and hover information
3. **Version Information**: Shows version information as diagnostics and hover text for each dependency
4. **Real-time Analysis**: Automatically analyzes package files when opened or modified

### What You'll See

When you open a `package.json` file:
- **Diagnostics**: Information messages appear next to each dependency showing the package name and version
- **Hover Text**: Hover over dependencies to see additional version information

When you open a `Cargo.toml` file:
- **Diagnostics**: Information messages appear for each Cargo dependency
- **Hover Text**: Shows package information when hovering over dependency lines

## Supported File Formats

### package.json (npm)
```json
{
  "dependencies": {
    "react": "^18.0.0",
    "lodash": "4.17.21"
  },
  "devDependencies": {
    "typescript": "^5.0.0"
  }
}
```

### Cargo.toml (Rust)
```toml
[dependencies]
serde = "1.0"
tokio = { version = "1.0", features = ["full"] }
```

### composer.json (PHP)
```json
{
  "require": {
    "symfony/console": "^6.0",
    "guzzlehttp/guzzle": "^7.0"
  }
}
```

## Development

### Prerequisites
- Rust (installed via rustup)
- Zed editor
- wasm32-wasip1 target: `rustup target add wasm32-wasip1`

### Building
```bash
# Check for errors
cargo check

# Build for WebAssembly
cargo build --target wasm32-wasip1

# Build optimized version
cargo build --target wasm32-wasip1 --release
```

### Project Structure
```
zed-version-lens/
├── Cargo.toml          # Rust project configuration
├── extension.toml      # Zed extension manifest
├── README.md          # This file
└── src/
    └── lib.rs         # Main extension code
```

## Roadmap

- [x] Basic package file detection and parsing
- [x] Support for npm, Cargo, Composer, Maven, Python
- [x] Configurable settings
- [ ] Real-time version checking against registries
- [ ] CodeLens integration (when supported by Zed)
- [ ] Click-to-update functionality
- [ ] Vulnerability checking
- [ ] Custom registry support

## Contributing

Contributions are welcome! Please feel free to submit issues and pull requests.

1. Fork the repository
2. Create a feature branch: `git checkout -b feature-name`
3. Make your changes
4. Add tests if applicable
5. Commit your changes: `git commit -am 'Add feature'`
6. Push to the branch: `git push origin feature-name`
7. Submit a pull request

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Acknowledgments

- Inspired by the VS Code Version Lens extension by pflannery
- Built for the Zed editor community
- Thanks to the Zed team for the excellent extension API
