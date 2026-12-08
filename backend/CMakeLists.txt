# CafeRide backend: WebSocket server + sensor poller.
add_executable(caferide-backend
    src/main.cpp
    src/ws_server.cpp
    src/sensors.cpp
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

if(MSVC)
    target_compile_options(caferide-backend PRIVATE /W4)
else()
    target_compile_options(caferide-backend PRIVATE -Wall -Wextra)
endif()