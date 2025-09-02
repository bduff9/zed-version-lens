#!/bin/bash
set -e

echo "Building Version Lens Extension for Zed..."

# Check if wasm32-wasip1 target is installed
if ! rustup target list --installed | grep -q "wasm32-wasip1"; then
    echo "Installing wasm32-wasip1 target..."
    rustup target add wasm32-wasip1
fi

# Check syntax first
echo "Checking syntax..."
cargo check

# Build the extension for WebAssembly
echo "Building for WebAssembly..."
cargo build --target wasm32-wasip1 --release

echo "Build complete! The extension is ready for installation in Zed."
echo ""
echo "To install in Zed:"
echo "1. Open Zed"
echo "2. Open the Extensions view"
echo "3. Click 'Install Dev Extension'"
echo "4. Select this directory: $(pwd)"
echo ""
echo "Extension file: target/wasm32-wasip1/release/version_lens.wasm"
