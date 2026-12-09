# Standalone Phase 2a spike. Not part of the main CafeRide build.
#
#   cmake -S spike -B cmake-build-spike
#   cmake --build cmake-build-spike -j
#   ./cmake-build-spike/ble_spike --list

cmake_minimum_required(VERSION 3.20)

project(caferide-ble-spike LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(simpleble CONFIG REQUIRED)

add_executable(ble_spike ble_spike.cpp)
target_link_libraries(ble_spike PRIVATE simpleble::simpleble)

# A bare CLI has no bundle Info.plist, so macOS may not show a Bluetooth
# permission prompt. Embedding one gives TCC a usage description and a bundle
# identity to attribute the request to.
if(APPLE)
    target_link_options(ble_spike PRIVATE
        "-sectcreate" "__TEXT" "__info_plist" "${CMAKE_CURRENT_SOURCE_DIR}/Info.plist")
endif()

if(NOT MSVC)
    target_compile_options(ble_spike PRIVATE -Wall -Wextra)
endif()
