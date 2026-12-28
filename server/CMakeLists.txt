# CafeRide server: WebSocket server + sensor poller + BLE transport.
add_executable(caferide-backend
    src/main.cpp
    src/application.cpp
    src/session.cpp
    src/cli.cpp
    src/backend.cpp
    src/ws_server.cpp
    src/sensors.cpp
    src/ble_source.cpp
    src/ble_worker.cpp
    src/ble_sensor_cache.cpp
    src/ble_device_registry.cpp
    src/ble_parsers.cpp
    src/ble_control.cpp
    src/ftms_codec.cpp
    src/prefs.cpp
    src/workout.cpp
    src/workout_store.cpp
)

target_include_directories(caferide-backend PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

# OpenSSL for SHA-1 (WebSocket handshake).
find_package(OpenSSL REQUIRED)

# Threads are needed for the BLE worker thread (std::thread).
find_package(Threads REQUIRED)

target_link_libraries(caferide-backend PRIVATE
    OpenSSL::Crypto
    Threads::Threads
)

# Real BLE via SimpleBLE. Optional so the backend still builds (mock-only) on
# machines without it; see docs/ARCHITECTURE.md §5.
find_package(simpleble CONFIG QUIET)
if(simpleble_FOUND)
    target_link_libraries(caferide-backend PRIVATE simpleble::simpleble)
    target_compile_definitions(caferide-backend PRIVATE HAVE_SIMPLEBLE=1)
    message(STATUS "SimpleBLE found: real BLE source enabled")
else()
    message(STATUS "SimpleBLE not found: mock-only build")
endif()

# A bare CLI has no bundle Info.plist; without one CoreBluetooth reports
# "Bluetooth is not enabled" on macOS even when it is on. Embed it on every
# macOS build (including mock-only packages) so the packaged binary always
# carries its own bundle identifier and Bluetooth usage descriptions.
if(APPLE)
    target_link_options(caferide-backend PRIVATE
        "-sectcreate" "__TEXT" "__info_plist" "${CMAKE_CURRENT_SOURCE_DIR}/Info.plist")
endif()

if(MSVC)
    target_compile_options(caferide-backend PRIVATE /W4)
else()
    target_compile_options(caferide-backend PRIVATE -Wall -Wextra)
endif()

# ---- Unit tests (protocol + parsers + control/cache/registry + workouts;
#      no hardware, no SimpleBLE) ----
add_executable(caferide-tests
    tests/unit_tests.cpp
    src/sensors.cpp
    src/ble_parsers.cpp
    src/ble_control.cpp
    src/ftms_codec.cpp
    src/ble_sensor_cache.cpp
    src/ble_device_registry.cpp
    src/workout.cpp
    src/workout_store.cpp
)
target_include_directories(caferide-tests PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)
target_link_libraries(caferide-tests PRIVATE Threads::Threads)

enable_testing()
add_test(NAME caferide-tests COMMAND caferide-tests)
