# CafeRide backend: WebSocket server + sensor poller.
add_executable(caferide-backend
    src/main.cpp
    src/ws_server.cpp
    src/sensors.cpp
    src/sensor_factory.cpp
    src/ble_source.cpp
)

target_include_directories(caferide-backend PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

# OpenSSL for SHA-1 (WebSocket handshake).
find_package(OpenSSL REQUIRED)

# Threads are needed for the poll/broadcast loop (std::thread).
find_package(Threads REQUIRED)

target_link_libraries(caferide-backend PRIVATE
    OpenSSL::Crypto
    Threads::Threads
)

# Real BLE via SimpleBLE. Optional so the backend still builds (mock-only) on
# machines without it; see ARCHITECTURE.md §5.
find_package(simpleble CONFIG QUIET)
if(simpleble_FOUND)
    target_link_libraries(caferide-backend PRIVATE simpleble::simpleble)
    target_compile_definitions(caferide-backend PRIVATE HAVE_SIMPLEBLE=1)
    message(STATUS "SimpleBLE found: real BLE source enabled")

    # A bare CLI has no bundle Info.plist; without one CoreBluetooth reports
    # "Bluetooth is not enabled" on macOS even when it is on.
    if(APPLE)
        target_link_options(caferide-backend PRIVATE
            "-sectcreate" "__TEXT" "__info_plist" "${CMAKE_CURRENT_SOURCE_DIR}/Info.plist")
    endif()
else()
    message(STATUS "SimpleBLE not found: mock-only build")
endif()

if(MSVC)
    target_compile_options(caferide-backend PRIVATE /W4)
else()
    target_compile_options(caferide-backend PRIVATE -Wall -Wextra)
endif()