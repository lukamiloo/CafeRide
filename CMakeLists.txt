cmake_minimum_required(VERSION 3.20)

project(CafeRide
    VERSION 0.1.0
    DESCRIPTION "OS-agnostic cycling trainer tracking: C++ BLE backend + TypeScript frontend over a binary WebSocket protocol"
    LANGUAGES CXX
)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Keep build trees tidy.
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/bin)

# Platform-specific BLE transport libraries (only linked when a real source
# backend is added; the mock source needs nothing).
if(APPLE)
    # CoreBluetooth framework for macOS BLE (unused by the mock source).
    # find_library(COREBLUETOOTH_FRAMEWORK CoreBluetooth)
elseif(UNIX)
    # BlueZ / D-Bus for Linux BLE (unused by the mock source).
    # pkg_check_modules(BLUEZ REQUIRED bluez5-qt5)
elseif(WIN32)
    # WinRT Bluetooth API (unused by the mock source).
endif()

add_subdirectory(backend)