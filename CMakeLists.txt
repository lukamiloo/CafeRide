cmake_minimum_required(VERSION 3.20)

project(CafeRide
    VERSION 0.1.0
    DESCRIPTION "OS-agnostic cycling trainer tracking: C++ BLE backend + TypeScript frontend over a binary WebSocket protocol"
    LANGUAGES CXX
)

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Keep build trees tidy.
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/bin)

# Unit tests are registered by the server subdirectory; enable_testing() here
# so `ctest` at the top level discovers them.
enable_testing()

# BLE transport: SimpleBLE provides one cross-platform implementation for
# macOS/Linux/Windows (see docs/ARCHITECTURE.md §5). It is optional and wired up
# in server/CMakeLists.txt so the backend still builds (mock-only) without it.

add_subdirectory(server)